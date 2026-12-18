// LRC lyrics: "[mm:ss.xx]line". Pure functions, tested in lrc.test.ts.

export interface LrcLine {
  /** Seconds from the start of the song. */
  t: number;
  text: string;
}

/**
 * Parses LRC text into lines sorted by time. A line can carry several times
 * ("[00:12.00][01:30.00]chorus"). Tags like [ar:...] are skipped, word
 * timings (<00:12.34>) are dropped, and [offset:+250] (milliseconds, positive
 * means earlier) is applied.
 */
export function parseLrc(text: string): LrcLine[] {
  const out: LrcLine[] = [];
  let offset = 0;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    const off = /^\[offset:\s*([+-]?\d+)\s*\]$/i.exec(line);
    if (off) {
      offset = Number(off[1]) / 1000;
      continue;
    }
    const times: number[] = [];
    let rest = line;
    for (;;) {
      const m = /^\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/.exec(rest);
      if (!m) break;
      const frac = m[3] ? Number(m[3]) / Math.pow(10, m[3].length) : 0;
      times.push(Number(m[1]) * 60 + Number(m[2]) + frac);
      rest = rest.slice(m[0].length);
    }
    if (!times.length) continue;
    const words = rest.replace(/<\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?>/g, '').replace(/\s+/g, ' ').trim();
    for (const t of times) out.push({ t, text: words });
  }
  // Stable sort keeps lines with the same time in file order.
  return out
    .map((l, i) => ({ l, i }))
    .sort((a, b) => a.l.t - b.l.t || a.i - b.i)
    .map(({ l }) => ({ t: Math.max(0, l.t - offset), text: l.text }));
}

/** Index of the line being sung at `pos` seconds, or -1 before the first one. */
export function activeLine(lines: LrcLine[], pos: number): number {
  let lo = 0;
  let hi = lines.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lines[mid].t <= pos + 0.05) {
      found = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return found;
}

/** Plain lyrics as lines (blank lines kept as stanza breaks). */
export function plainLines(text: string): string[] {
  return text.replace(/\r/g, '').split('\n').map((l) => l.trim());
}

/** A line in the lyrics editor: its time in seconds, or null before it's timed. */
export interface EditLine {
  t: number | null;
  text: string;
}

const TIME = /^\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/;
const TAG = /^\[[a-z#]+:.*\]$/i;

/**
 * Lyrics text (plain or LRC) as editor lines: one per line of words, with
 * its first time if it has one. Blank lines and tags like [ar:...] are left
 * out; a timed line with no words (a break) is kept as "".
 */
export function toEditLines(text: string): EditLine[] {
  const out: EditLine[] = [];
  for (const raw of text.split(/\r?\n/)) {
    let line = raw.trim();
    if (!line || TAG.test(line)) continue;
    let t: number | null = null;
    for (;;) {
      const m = TIME.exec(line);
      if (!m) break;
      const frac = m[3] ? Number(m[3]) / Math.pow(10, m[3].length) : 0;
      if (t === null) t = Number(m[1]) * 60 + Number(m[2]) + frac;
      line = line.slice(m[0].length);
    }
    const words = line.replace(/<\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?>/g, '').replace(/\s+/g, ' ').trim();
    if (!words && t === null) continue;
    out.push({ t, text: words });
  }
  return out;
}

/** Seconds as an LRC time: "[01:02.35]". */
export function lrcTime(sec: number): string {
  const cs = Math.max(0, Math.round(sec * 100));
  const m = Math.floor(cs / 6000);
  const s = Math.floor(cs / 100) % 60;
  const c = cs % 100;
  return `[${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(c).padStart(2, '0')}]`;
}

/** Editor lines back to text: LRC when any line is timed, plain otherwise. */
export function fromEditLines(lines: EditLine[]): string {
  const timed = lines.some((l) => l.t !== null);
  return lines
    .filter((l) => l.text || l.t !== null)
    .map((l) => (timed && l.t !== null ? `${lrcTime(l.t)}${l.text}` : l.text))
    .join('\n');
}
