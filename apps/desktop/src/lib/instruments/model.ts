// Hears which instruments are in a moment of sound. This runs YAMNet, a small
// neural network by Google trained on two million clips (packed by
// scripts/instruments-model.py), on this device: no sound leaves it.
// Same as the Android app's data/InstrumentModel.kt.

/** The sample rate the model listens at. */
const RATE = 16000;
const WINDOW = 400;
const HOP = 160;
const FFT = 512;
const MELS = 64;
/** The model's classes in the file start here in AudioSet's list (24 is Singing). */
export const FIRST_CLASS = 24;
export const CLASSES = 253;
/** Frames in one listen: about two thirds of a second. */
export const FRAMES = 64;

/** Output channels and stride of each depthwise + pointwise pair after the first layer. */
const PAIRS: [number, number][] = [
  [64, 1], [128, 2], [128, 1], [256, 2], [256, 1], [512, 2], [512, 1],
  [512, 1], [512, 1], [512, 1], [512, 1], [1024, 2], [1024, 1],
];

interface Layer {
  w: Float32Array;
  bias: Float32Array;
}

/** An image of height × width × channels. */
interface Grid {
  h: number;
  w: number;
  c: number;
  d: Float32Array;
}

/** How loud (RMS) sound is made before it's listened to: like most mastered music. */
const LOUDNESS = 0.15;

/** Seconds of sound one listen needs. */
export const LISTEN_SECONDS = ((FRAMES - 1) * HOP + WINDOW) / RATE;

/** Resamples to 16 kHz with a windowed sinc, so higher sounds don't fold back into lower ones. */
export function resample(x: Float32Array, rate: number): Float32Array {
  if (rate === RATE) return x.slice();
  const step = rate / RATE;
  const cut = Math.min(1, 1 / step) * 0.95;
  const half = Math.ceil(8 / cut);
  const out = new Float32Array(Math.floor(x.length / step));
  for (let i = 0; i < out.length; i++) {
    const at = i * step;
    const from = Math.max(0, Math.ceil(at - half));
    const to = Math.min(x.length - 1, Math.floor(at + half));
    let sum = 0;
    let norm = 0;
    for (let k = from; k <= to; k++) {
      const d = k - at;
      const s = d === 0 ? 1 : Math.sin(Math.PI * d * cut) / (Math.PI * d * cut);
      const w = s * (0.5 + 0.5 * Math.cos((Math.PI * d) / (half + 1)));
      sum += x[k] * w;
      norm += w;
    }
    out[i] = sum / norm;
  }
  return out;
}

/** In-place radix-2 FFT; the sizes must be the same power of two. */
function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1;
    for (let k = 0; k < half; k++) {
      const wr = Math.cos((-2 * Math.PI * k) / len);
      const wi = Math.sin((-2 * Math.PI * k) / len);
      for (let a = k; a < n; a += len) {
        const b = a + half;
        const xr = re[b] * wr - im[b] * wi;
        const xi = re[b] * wi + im[b] * wr;
        re[b] = re[a] - xr;
        im[b] = im[a] - xi;
        re[a] += xr;
        im[a] += xi;
      }
    }
  }
}

const mel = (hz: number) => 1127 * Math.log(1 + hz / 700);

export class InstrumentModel {
  private first: Layer;
  private pairs: { deep: Layer; point: Layer; stride: number }[] = [];
  private head: Layer;
  private hann = Float64Array.from({ length: WINDOW }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / WINDOW));
  private melWeights: Float32Array;

  /** Reads the packed file (see scripts/instruments-model.py for its layout). */
  constructor(file: ArrayBuffer) {
    if (new TextDecoder().decode(new Uint8Array(file, 0, 4)) !== 'FMI1') throw new Error('not an instrument model');
    const shapes: [number, number][] = [[9, 32]];
    let c = 32;
    for (const [out] of PAIRS) {
      shapes.push([9, c], [c, out]);
      c = out;
    }
    shapes.push([c, CLASSES]);
    const view = new DataView(file);
    let floatAt = 4;
    let intAt = 4 + shapes.reduce((n, [, out]) => n + out * 8, 0);
    const layers = shapes.map(([inputs, out]): Layer => {
      const read = () => {
        const f = new Float32Array(out);
        for (let i = 0; i < out; i++, floatAt += 4) f[i] = view.getFloat32(floatAt, true);
        return f;
      };
      const scale = read();
      const bias = read();
      const packed = new Int8Array(file, intAt, inputs * out);
      intAt += packed.length;
      const w = new Float32Array(packed.length);
      for (let i = 0, k = 0; i < inputs; i++) for (let o = 0; o < out; o++, k++) w[k] = packed[k] * scale[o];
      return { w, bias };
    });
    this.first = layers[0];
    PAIRS.forEach(([, stride], i) => this.pairs.push({ deep: layers[1 + i * 2], point: layers[2 + i * 2], stride }));
    this.head = layers[layers.length - 1];

    const bins = FFT / 2 + 1;
    this.melWeights = new Float32Array(MELS * bins);
    const lo = mel(125);
    const gap = (mel(7500) - lo) / (MELS + 1);
    for (let b = 1; b < bins; b++) {
      const m = mel((b * RATE) / FFT);
      for (let i = 0; i < MELS; i++) {
        const left = lo + i * gap;
        this.melWeights[i * bins + b] = Math.max(0, Math.min((m - left) / gap, (left + 2 * gap - m) / gap));
      }
    }
  }

  /**
   * How sure the model is of each class (0..1), for up to [LISTEN_SECONDS] of
   * mono sound at `rate`. Null when there's too little to go on, or silence.
   */
  listen(samples: Float32Array, rate: number): Float32Array | null {
    const x = resample(samples, rate);
    const frames = Math.min(FRAMES, 1 + Math.floor((x.length - WINDOW) / HOP));
    if (frames < 32) return null;
    // The same loudness whatever the volume is set to.
    let power = 0;
    for (const v of x) power += v * v;
    const loud = Math.sqrt(power / x.length);
    if (loud < 1e-4) return null;
    for (let i = 0; i < x.length; i++) x[i] *= LOUDNESS / loud;
    let g = this.spectrogram(x, frames);
    g = this.conv(g);
    for (const p of this.pairs) g = this.point(this.deep(g, p.deep, p.stride), p.point);
    const mean = new Float32Array(g.c);
    for (let i = 0; i < g.d.length; i++) mean[i % g.c] += g.d[i];
    const out = Float32Array.from(this.head.bias);
    for (let i = 0; i < g.c; i++) {
      const v = mean[i] / (g.h * g.w);
      for (let o = 0, k = i * CLASSES; o < CLASSES; o++, k++) out[o] += v * this.head.w[k];
    }
    return out.map((v) => 1 / (1 + Math.exp(-v)));
  }

  private spectrogram(x: Float32Array, frames: number): Grid {
    const d = new Float32Array(frames * MELS);
    const bins = FFT / 2 + 1;
    const re = new Float64Array(FFT);
    const im = new Float64Array(FFT);
    for (let f = 0; f < frames; f++) {
      re.fill(0);
      im.fill(0);
      for (let i = 0; i < WINDOW; i++) re[i] = x[f * HOP + i] * this.hann[i];
      fft(re, im);
      for (let b = 0; b < bins; b++) re[b] = Math.hypot(re[b], im[b]);
      for (let m = 0; m < MELS; m++) {
        let s = 0;
        for (let b = 1, k = m * bins + 1; b < bins; b++, k++) s += re[b] * this.melWeights[k];
        d[f * MELS + m] = Math.log(s + 0.001);
      }
    }
    return { h: frames, w: MELS, c: 1, d };
  }

  /** The first layer: 3×3 over the spectrogram, every other step. */
  private conv(g: Grid): Grid {
    const { w, bias } = this.first;
    const c = bias.length;
    const o = sized(g, 2, c);
    const [top, left] = [before(g.h, 2), before(g.w, 2)];
    for (let y = 0, at = 0; y < o.h; y++)
      for (let x = 0; x < o.w; x++, at += c) {
        for (let k = 0; k < c; k++) o.d[at + k] = bias[k];
        for (let j = 0; j < 9; j++) {
          const sy = y * 2 - top + ((j / 3) | 0);
          const sx = x * 2 - left + (j % 3);
          if (sy < 0 || sx < 0 || sy >= g.h || sx >= g.w) continue;
          const v = g.d[sy * g.w + sx];
          for (let k = 0, i = j * c; k < c; k++, i++) o.d[at + k] += v * w[i];
        }
        for (let k = at; k < at + c; k++) if (o.d[k] < 0) o.d[k] = 0;
      }
    return o;
  }

  /** 3×3 over each channel on its own. */
  private deep(g: Grid, { w, bias }: Layer, stride: number): Grid {
    const c = g.c;
    const o = sized(g, stride, c);
    const [top, left] = [before(g.h, stride), before(g.w, stride)];
    for (let y = 0, at = 0; y < o.h; y++)
      for (let x = 0; x < o.w; x++, at += c) {
        for (let k = 0; k < c; k++) o.d[at + k] = bias[k];
        for (let j = 0; j < 9; j++) {
          const sy = y * stride - top + ((j / 3) | 0);
          const sx = x * stride - left + (j % 3);
          if (sy < 0 || sx < 0 || sy >= g.h || sx >= g.w) continue;
          const from = (sy * g.w + sx) * c;
          const i = j * c;
          for (let k = 0; k < c; k++) o.d[at + k] += g.d[from + k] * w[i + k];
        }
        for (let k = at; k < at + c; k++) if (o.d[k] < 0) o.d[k] = 0;
      }
    return o;
  }

  /** Mixes the channels at each point. */
  private point(g: Grid, { w, bias }: Layer): Grid {
    const c = bias.length;
    const o = sized(g, 1, c);
    const row = new Float32Array(c);
    for (let p = 0; p < g.h * g.w; p++) {
      row.set(bias);
      for (let i = 0; i < g.c; i++) {
        const v = g.d[p * g.c + i];
        if (v === 0) continue;
        for (let k = 0, j = i * c; k < c; k++, j++) row[k] += v * w[j];
      }
      const at = p * c;
      for (let k = 0; k < c; k++) o.d[at + k] = row[k] > 0 ? row[k] : 0;
    }
    return o;
  }
}

function sized(g: Grid, stride: number, c: number): Grid {
  const h = Math.ceil(g.h / stride);
  const w = Math.ceil(g.w / stride);
  return { h, w, c, d: new Float32Array(h * w * c) };
}

/** Padding before the first row or column, so the output covers the whole input. */
function before(n: number, stride: number): number {
  return Math.max(0, (Math.ceil(n / stride) - 1) * stride + 3 - n) >> 1;
}
