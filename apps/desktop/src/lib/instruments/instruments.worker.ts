// Runs the instrument model away from the page, so listening never makes the
// app stutter. Send { url } once, then { samples, rate }; answers with scores.
import { InstrumentModel } from './model';

let model: Promise<InstrumentModel> | null = null;

self.onmessage = async (e: MessageEvent<{ url?: string; samples?: Float32Array; rate?: number }>) => {
  const { url, samples, rate } = e.data;
  if (url) {
    model = fetch(url).then(async (r) => {
      if (!r.ok) throw new Error(`instrument model: ${r.status}`);
      return new InstrumentModel(await r.arrayBuffer());
    });
    model.catch(() => undefined);
    return;
  }
  if (!samples || !rate) return;
  try {
    self.postMessage((await model)?.listen(samples, rate) ?? null);
  } catch {
    self.postMessage(null);
  }
};
