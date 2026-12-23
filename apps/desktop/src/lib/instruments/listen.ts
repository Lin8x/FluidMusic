// Which instruments are in the song playing now, heard from its sound.
import { signal } from '@preact/signals';
import { audioEars } from '../player';
import { Ear, type Mix } from './families';
import { LISTEN_SECONDS } from './model';

/** The instruments heard, and in which song; null until it has listened a little. */
export const heard = signal<{ song: string; mix: Mix } | null>(null);

/** How often to listen. */
const EVERY_MS = 1200;

let worker: Worker | null = null;
let failed = false;

function start(): Worker | null {
  if (worker || failed || typeof Worker === 'undefined') return worker;
  try {
    worker = new Worker(new URL('./instruments.worker.ts', import.meta.url), { type: 'module' });
    worker.postMessage({ url: new URL('models/instruments.bin', document.baseURI).href });
    worker.addEventListener('error', () => {
      failed = true;
      worker = null;
    });
  } catch {
    failed = true;
  }
  return worker;
}

/** Listens to `song` until the returned function is called. */
export function listenTo(song: string): () => void {
  const ear = new Ear();
  const w = start();
  if (!w) return () => undefined;
  let waiting = false;
  const onAnswer = (e: MessageEvent<Float32Array | null>) => {
    waiting = false;
    if (!e.data) return;
    ear.add(e.data);
    const mix = ear.mix();
    if (mix) heard.value = { song, mix };
  };
  w.addEventListener('message', onAnswer);
  const timer = setInterval(() => {
    const wave = audioEars()?.wave;
    if (!wave || waiting || document.hidden) return;
    const rate = wave.context.sampleRate;
    const all = new Float32Array(wave.fftSize);
    wave.getFloatTimeDomainData(all);
    const samples = all.slice(-Math.ceil(LISTEN_SECONDS * rate) - 64);
    // Not a full stretch of sound yet (it just started), or none is shared.
    if (samples[0] === 0 && samples[1] === 0 && samples[2] === 0) return;
    waiting = true;
    w.postMessage({ samples, rate }, [samples.buffer]);
  }, EVERY_MS);
  return () => {
    clearInterval(timer);
    w.removeEventListener('message', onAnswer);
  };
}
