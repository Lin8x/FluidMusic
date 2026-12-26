// Rewind's own player. The songs it plays are part of the show: they don't
// touch your queue, and they don't count as plays in your history.
//
// Three audio elements take turns, so the next song is already loaded when
// its scene starts, and the one playing only fades once the next is heard.
import type { Track } from '../lib/api';
import type { LrcLine } from '../lib/lrc';
import { clipStart, type Clip } from './story';

export interface SoundHost {
  /** Address of a song. `attempt` counts up from 0 as addresses fail; null when there are no more. */
  url(t: Track, attempt: number): Promise<string | null>;
  /** 0 to 1, with your volume and ReplayGain. */
  volume(t: Track): number;
  /** Timed lyrics, if there are any. */
  lyrics(t: Track): Promise<LrcLine[] | null>;
  /** The chosen audio output's id ('' for the system's). */
  sink?: string;
}

interface Deck {
  el: HTMLAudioElement;
  gain: GainNode | null;
  filter: BiquadFilterNode | null;
  key: string;
  clip: Clip | null;
  start: number;
  attempt: number;
  fade: number;
  target: number;
  used: number;
}

type Sinkable = { setSinkId?: (id: string) => Promise<void> };

const FADE_S = 0.8;
const OPEN_HZ = 20000;
const MUFFLED_HZ = 340;
/** A tenth of a second of nothing, to get each element allowed to play from your press. */
const SILENCE = 'data:audio/wav;base64,UklGRjQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YRAAAACAgICAgICAgICAgICAgICA';

const keyOf = (c: Clip) => `${c.track.id}|${c.from}`;

export class Sound {
  /** Levels right now, 0 to 1. `beat` jumps on each kick and falls away. */
  beat = 0;
  level = 0;
  /** Sixteen bands, low to high. */
  readonly bands = new Float32Array(16);
  onNow: (t: Track | null) => void = () => undefined;

  private decks: Deck[] = [];
  private cur: Deck | null = null;
  private wanted: Deck | null = null;
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private ear: AnalyserNode | null = null;
  private bins = new Uint8Array(0);
  private lowAvg = 0.3;
  private timer: ReturnType<typeof setInterval> | undefined;
  private held = false;
  private _muted = false;
  private turn = 0;
  private closed = false;

  constructor(private host: SoundHost) {}

  /** Call from a click: browsers only let sound start from one. */
  open(): void {
    if (this.decks.length) return;
    this.connect();
    for (let i = 0; i < 3; i++) this.decks.push(this.makeDeck());
    this.timer = setInterval(() => this.step(0.04), 40);
  }

  private connect(): void {
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    // Where Web Audio can't use the output you chose, play straight to it, without the visuals hearing it.
    if (!AC || (this.host.sink && !('setSinkId' in AC.prototype))) return;
    try {
      const ctx = new AC();
      if (this.host.sink) void (ctx as AudioContext & Sinkable).setSinkId?.(this.host.sink).catch(() => undefined);
      this.master = ctx.createGain();
      this.ear = ctx.createAnalyser();
      this.ear.fftSize = 1024;
      this.ear.smoothingTimeConstant = 0.6;
      this.bins = new Uint8Array(this.ear.frequencyBinCount);
      this.master.connect(this.ear);
      this.ear.connect(ctx.destination);
      void ctx.resume().catch(() => undefined);
      this.ctx = ctx;
    } catch {
      this.ctx = null;
    }
  }

  private makeDeck(): Deck {
    const el = new Audio();
    el.preload = 'auto';
    el.crossOrigin = 'anonymous';
    const d: Deck = { el, gain: null, filter: null, key: '', clip: null, start: 0, attempt: 0, fade: 0, target: 0, used: 0 };
    if (this.ctx && this.master) {
      d.filter = this.ctx.createBiquadFilter();
      d.filter.type = 'lowpass';
      d.filter.frequency.value = OPEN_HZ;
      d.gain = this.ctx.createGain();
      d.gain.gain.value = 0;
      this.ctx.createMediaElementSource(el).connect(d.filter).connect(d.gain).connect(this.master);
    } else if (this.host.sink) void (el as HTMLAudioElement & Sinkable).setSinkId?.(this.host.sink).catch(() => undefined);
    el.addEventListener('playing', () => d === this.wanted && d.clip && el.src !== SILENCE && this.heard(d));
    el.addEventListener('error', () => d.clip && el.src !== SILENCE && void this.load(d, d.attempt + 1));
    el.src = SILENCE;
    void el.play().catch(() => undefined);
    return d;
  }

  /** The song asked for has started: the others fade out under it. */
  private heard(d: Deck): void {
    if (this.closed) return;
    for (const x of this.decks) x.target = x === d ? 1 : 0;
    this.cur = d;
    this.onNow(d.clip?.track ?? null);
  }

  private async load(d: Deck, attempt: number): Promise<void> {
    const clip = d.clip;
    const key = d.key;
    if (!clip) return;
    d.attempt = attempt;
    const [url, lines] = await Promise.all([
      this.host.url(clip.track, attempt).catch(() => null),
      // Slow lyrics don't hold the song up.
      Promise.race([this.host.lyrics(clip.track).catch(() => null), new Promise<null>((r) => setTimeout(() => r(null), 1500))]),
    ]);
    if (d.key !== key || this.closed) return;
    if (!url) {
      d.key = '';
      d.clip = null;
      return;
    }
    d.start = clipStart(clip.track.duration_ms / 1000, lines, clip);
    d.el.addEventListener('loadedmetadata', () => d.key === key && d.start > 0 && (d.el.currentTime = d.start), { once: true });
    d.el.src = url;
    if (d === this.wanted && !this.held) void d.el.play().catch(() => undefined);
    else d.el.load();
  }

  /** Loads a clip so it can start at once. */
  prepare(clip: Clip): Deck | null {
    if (!this.decks.length) return null;
    const key = keyOf(clip);
    let d = this.decks.find((x) => x.key === key);
    if (!d) {
      // Not the one you hear, nor the one about to be; the quietest, then the longest unused.
      d = this.decks.filter((x) => x !== this.cur && x !== this.wanted).sort((a, b) => a.fade - b.fade || a.used - b.used)[0];
      if (!d) return null;
      d.el.pause();
      d.fade = d.target = 0;
      d.key = key;
      d.clip = clip;
      this.apply(d);
      void this.load(d, 0);
    }
    d.used = ++this.turn;
    return d;
  }

  play(clip: Clip): void {
    const d = this.prepare(clip);
    if (!d) return;
    d.clip = clip;
    if (d.filter && this.ctx) d.filter.frequency.setTargetAtTime(clip.muffled ? MUFFLED_HZ : OPEN_HZ, this.ctx.currentTime, 0.05);
    this.wanted = d;
    if (!d.el.paused && d.fade > 0) return this.heard(d);
    if (d.fade === 0 && d.el.readyState > 0 && Math.abs(d.el.currentTime - d.start) > 0.5) d.el.currentTime = d.start;
    if (!this.held && d.el.src && d.el.src !== SILENCE) void d.el.play().catch(() => undefined);
  }

  /** Lifts the muffling off the song playing. */
  clear(): void {
    if (this.cur?.filter && this.ctx) this.cur.filter.frequency.setTargetAtTime(OPEN_HZ, this.ctx.currentTime, 0.25);
  }

  hold(on: boolean): void {
    if (this.held === on) return;
    this.held = on;
    for (const d of this.decks) {
      if (on) d.el.pause();
      else if ((d === this.wanted || d.target > 0) && d.clip) void d.el.play().catch(() => undefined);
    }
  }

  set muted(on: boolean) {
    this._muted = on;
    for (const d of this.decks) this.apply(d);
  }

  /** Seconds into the song you hear. */
  get position(): number {
    return this.cur?.el.currentTime ?? 0;
  }
  get now(): Track | null {
    return this.cur?.clip?.track ?? null;
  }

  private apply(d: Deck): void {
    const v = d.clip ? this.host.volume(d.clip.track) * Math.sin((d.fade * Math.PI) / 2) : 0;
    if (d.gain) {
      d.gain.gain.value = this._muted ? 0 : v;
    } else {
      d.el.volume = Math.min(1, v);
      d.el.muted = this._muted;
    }
  }

  private step(dt: number): void {
    if (this.held && !this.closed) return;
    for (const d of this.decks) {
      if (d.fade === d.target) continue;
      const by = dt / FADE_S;
      d.fade = d.fade < d.target ? Math.min(d.target, d.fade + by) : Math.max(d.target, d.fade - by);
      this.apply(d);
      if (d.fade === 0) d.el.pause();
    }
  }

  /** Reads the levels; call once a frame. */
  listen(dt: number): void {
    this.beat *= Math.exp(-dt * 6);
    if (!this.ear || this.held) {
      this.level *= Math.exp(-dt * 4);
      for (let i = 0; i < 16; i++) this.bands[i] *= Math.exp(-dt * 4);
      return;
    }
    this.ear.getByteFrequencyData(this.bins);
    let sum = 0;
    let from = 1;
    for (let i = 0; i < 16; i++) {
      const to = Math.max(from + 1, Math.round(1.44 ** i + 1));
      let n = 0;
      for (let k = from; k < to; k++) n += this.bins[Math.min(k, this.bins.length - 1)];
      this.bands[i] = n / (to - from) / 255;
      sum += this.bands[i];
      from = to;
    }
    this.level = sum / 16;
    const low = (this.bands[0] + this.bands[1] + this.bands[2]) / 3;
    // A kick is the low end well over where it has been lately.
    if (low > this.lowAvg * 1.12 && low > 0.25) this.beat = Math.min(1, Math.max(this.beat, 0.35 + (low - this.lowAvg) * 3));
    this.lowAvg += (low - this.lowAvg) * Math.min(1, dt * 3);
  }

  /** The sound of a tape winding back, for `ms`. */
  whirr(ms: number): void {
    const { ctx, master } = this;
    if (!ctx || !master || this._muted) return;
    const t = ctx.currentTime;
    const end = t + ms / 1000;
    const vol = Math.min(1, this.host.volume({} as Track)) * 0.16;
    const out = ctx.createGain();
    out.gain.setValueAtTime(0, t);
    out.gain.linearRampToValueAtTime(vol, t + 0.25);
    out.gain.setValueAtTime(vol, end - 0.18);
    out.gain.linearRampToValueAtTime(0, end);
    out.connect(master);
    const noise = ctx.createBufferSource();
    const buf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    noise.buffer = buf;
    noise.loop = true;
    const band = ctx.createBiquadFilter();
    band.type = 'bandpass';
    band.Q.value = 3;
    band.frequency.setValueAtTime(700, t);
    band.frequency.exponentialRampToValueAtTime(3800, end - 0.4);
    band.frequency.exponentialRampToValueAtTime(300, end);
    noise.connect(band).connect(out);
    // Squeaky chatter, faster as it speeds up.
    const chirp = ctx.createOscillator();
    chirp.type = 'triangle';
    chirp.frequency.setValueAtTime(500, t);
    chirp.frequency.exponentialRampToValueAtTime(1900, end - 0.4);
    chirp.frequency.exponentialRampToValueAtTime(120, end);
    const wobble = ctx.createOscillator();
    wobble.frequency.setValueAtTime(9, t);
    wobble.frequency.linearRampToValueAtTime(26, end);
    const depth = ctx.createGain();
    depth.gain.value = 420;
    wobble.connect(depth).connect(chirp.frequency);
    const quiet = ctx.createGain();
    quiet.gain.value = 0.35;
    chirp.connect(quiet).connect(out);
    for (const n of [noise, chirp, wobble]) {
      n.start(t);
      n.stop(end + 0.05);
    }
  }

  /** Fades everything out and lets go of it. */
  close(): void {
    if (this.closed) return;
    this.closed = true;
    for (const d of this.decks) d.target = 0;
    setTimeout(() => {
      clearInterval(this.timer);
      for (const d of this.decks) {
        d.clip = null;
        d.key = '';
        d.el.pause();
        d.el.removeAttribute('src');
        d.el.load();
      }
      void this.ctx?.close().catch(() => undefined);
    }, FADE_S * 1000 + 100);
  }
}
