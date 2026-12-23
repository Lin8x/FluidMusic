// The "Auto" visual: draws the instruments in the song as they play (see
// lib/instruments). Before it has heard enough, or when the sound can't be
// heard (another device, a browser that won't share it), the song's genre
// says which instruments to draw, moving to a steady beat.
import { useEffect, useRef } from 'preact/hooks';
import { genreMix } from '../lib/instruments/families';
import { heard, listenTo } from '../lib/instruments/listen';
import { BANDS, Scene, toRgb, type Sound } from '../lib/instruments/scene';
import { audioEars } from '../lib/player';

/** Where each band starts and ends in the analyser's bins, spaced like hearing. */
function bandBins(bins: number, rate: number): [number, number][] {
  const hz = rate / 2 / bins;
  const hi = Math.min(16000, (rate / 2) * 0.95);
  const edge = (i: number) => (40 * (hi / 40) ** (i / BANDS)) / hz;
  return Array.from({ length: BANDS }, (_, i) => {
    const a = Math.min(bins - 1, Math.max(1, Math.floor(edge(i))));
    return [a, Math.min(bins, Math.max(a + 1, Math.floor(edge(i + 1))))];
  });
}

export function InstrumentVisual({ song, genre, playing, colors, light, gain, bpm }: { song: string; genre?: string | null; playing: boolean; colors: string[]; light: boolean; gain: number; bpm: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const scene = useRef<Scene | null>(null);
  scene.current ??= new Scene();

  useEffect(() => (playing ? listenTo(song) : undefined), [song, playing]);

  const palette = colors.join();
  useEffect(() => {
    const el = canvas.current;
    const g = el?.getContext('2d');
    if (!el || !g) return;
    const s = scene.current!;
    const rgb = palette.split(',').map(toRgb);
    const usual = genreMix(genre);
    let data = new Uint8Array(0);
    let bins: [number, number][] = [];
    const bands = new Float32Array(BANDS);
    let silent = 0;
    let last = 0;
    let raf = 0;
    const hear = (): Sound | null => {
      const an = audioEars()?.bands;
      if (!an) return null;
      if (data.length !== an.frequencyBinCount) {
        data = new Uint8Array(an.frequencyBinCount);
        bins = bandBins(data.length, an.context.sampleRate);
      }
      an.getByteFrequencyData(data);
      let level = 0;
      for (let i = 0; i < BANDS; i++) {
        const [a, b] = bins[i];
        let top = 0;
        for (let k = a; k < b; k++) top = Math.max(top, data[k]);
        bands[i] = top / 255;
        level += bands[i] / BANDS;
      }
      silent = level === 0 ? silent + 1 : 0;
      // Silent for a few seconds: the browser isn't sharing the sound.
      if (silent > 180) return null;
      return { bands, level, bass: (bands[2] + bands[3] + bands[4] + bands[5]) / 4 };
    };
    const tick = (now: number) => {
      const dt = last ? Math.min(0.1, (now - last) / 1000) : 1 / 60;
      last = now;
      const dpr = Math.min(1.5, window.devicePixelRatio || 1);
      const [w, h] = [el.clientWidth, el.clientHeight];
      if (el.width !== Math.round(w * dpr) || el.height !== Math.round(h * dpr)) {
        el.width = Math.round(w * dpr);
        el.height = Math.round(h * dpr);
      }
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      s.step(dt, playing, playing ? hear() : null, heard.value?.song === song ? heard.value.mix : usual, gain, bpm);
      s.draw(g, w, h, rgb, light, dt);
      // After a pause, run until everything has settled.
      if (playing || !s.still) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [song, genre, playing, palette, light, gain, bpm]);

  return <canvas ref={canvas} class="vis-instruments" />;
}
