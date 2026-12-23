// Colours from a song's cover, for Now playing and its visuals (as Spotify
// does). Same as the Android app's data/CoverColors.kt. Without a cover, or
// when it can't be read, everything keeps the theme's own colours.
import { useEffect, useState } from 'preact/hooks';
import type { Track } from './api';
import { api, coverVersion, prefersLight, settings } from './store';
import { contrast, hexToHsl, hslToHex, isLight, themeVars } from './theme';

export interface CoverColors {
  /** The cover's main colours, most striking first (one to four). */
  main: string[];
}

/** What the screen uses, fitted to light or dark mode. */
export interface CoverLook {
  /** Instead of the theme's accent. */
  accent: string;
  accentInk: string;
  /** Rich and dark enough for white text on it. */
  card: string;
  /** Behind the page: the theme's text reads on it. */
  wash: string;
  /** For the visuals, bright (or deep, in light mode) enough to see. Always four. */
  vis: string[];
}

/** Pixels on each side covers are shrunk to before looking at them. */
const SIDE = 48;

/**
 * The main colours of an image, from its RGBA pixels. Similar pixels are
 * counted together; vivid colours count for more than their size, so a small
 * red title on a grey photo still gives red.
 */
export function mainColors(px: ArrayLike<number>): CoverColors | null {
  const boxes = new Map<number, [n: number, r: number, g: number, b: number]>();
  let seen = 0;
  for (let i = 0; i + 3 < px.length; i += 4) {
    if (px[i + 3] < 128) continue;
    seen++;
    const key = ((px[i] >> 5) << 6) | ((px[i + 1] >> 5) << 3) | (px[i + 2] >> 5);
    const b = boxes.get(key) ?? [0, 0, 0, 0];
    b[0]++;
    b[1] += px[i];
    b[2] += px[i + 1];
    b[3] += px[i + 2];
    boxes.set(key, b);
  }
  if (!seen) return null;
  const found = [...boxes.values()]
    .filter(([n]) => n / seen >= 0.004)
    .map(([n, r, g, b]) => {
      const rgb = [r / n, g / n, b / n].map(Math.round);
      const chroma = (Math.max(...rgb) - Math.min(...rgb)) / 255;
      const hex = '#' + rgb.map((v) => v.toString(16).padStart(2, '0')).join('').toUpperCase();
      return { hex, chroma, score: Math.sqrt(n / seen) * (0.04 + chroma), hsl: hexToHsl(hex) };
    })
    .sort((a, b) => b.score - a.score);
  if (!found.length) return null;
  const picked = [found[0]];
  for (const c of found.slice(1)) {
    if (picked.length === 4) break;
    // Greys and faint tints only come along when the cover has little else.
    if (picked[0].chroma > 0.15 && c.chroma < 0.12) continue;
    if (c.score < found[0].score * 0.12) break;
    const apart = picked.every((p) => {
      const turn = Math.abs(p.hsl[0] - c.hsl[0]);
      return Math.min(turn, 360 - turn) >= 24 || Math.abs(p.hsl[2] - c.hsl[2]) >= 28;
    });
    if (apart) picked.push(c);
  }
  return { main: picked.map((c) => c.hex) };
}

const between = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

/** `hex` made darker (or lighter) until `ink` reads on it. */
function until(hsl: [number, number, number], step: number, ink: string, ratio: number): string {
  let [h, s, l] = hsl;
  while (l > 0 && l < 100 && contrast(hslToHex(h, s, l), ink) < ratio) l += step;
  return hslToHex(h, s, between(l, 0, 100));
}

export function coverLook({ main }: CoverColors, light: boolean, ink: string): CoverLook {
  const hsl = main.map(hexToHsl);
  // A black and white cover gets light greys, not a made-up colour.
  const shown = hsl.map(([h, s, l]): [number, number, number] =>
    light ? [h, s < 12 ? s : between(s, 45, 90), between(l, 32, 46)] : [h, s < 12 ? s : between(s, 50, 95), between(l, s < 12 ? 72 : 58, s < 12 ? 88 : 72)],
  );
  const vis = shown.map((c) => hslToHex(...c));
  // Covers with one or two colours: shades of them make up the rest.
  for (let i = 0; vis.length < 4; i++) {
    const [h, s, l] = shown[i % shown.length];
    const turn = s < 12 ? 0 : i % 2 ? -22 : 22;
    vis.push(hslToHex((h + turn + 360) % 360, s, between(l + (light ? -8 : 12) * (i % 2 ? -1 : 1), 25, 88)));
  }
  const [h, s, l] = hsl[0];
  const rich = s < 12 ? s : between(s, 35, 80);
  const [ah, as, al] = shown[0];
  return {
    accent: vis[0],
    accentInk: hslToHex(ah, as, between(al + (light ? -12 : 10), 20, 90)),
    card: until([h, rich, between(l, 26, 46)], -1, '#FFFFFF', 4.6),
    wash: light ? until([h, rich, 82], 1, ink, 7) : until([h, rich, between(l, 18, 34)], -1, ink, 7),
    vis,
  };
}

const known = new Map<string, Promise<CoverColors | null>>();

async function read(url: string): Promise<CoverColors | null> {
  const r = await fetch(url);
  if (!r.ok) return null;
  const bmp = await createImageBitmap(await r.blob(), { resizeWidth: SIDE, resizeHeight: SIDE, resizeQuality: 'medium' });
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIDE;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(bmp, 0, 0);
  bmp.close();
  return mainColors(ctx.getImageData(0, 0, SIDE, SIDE).data);
}

/** The colours of the cover at `url`; each cover is read once. */
export function colorsOf(url: string): Promise<CoverColors | null> {
  let got = known.get(url);
  if (!got) {
    // Unreadable now (offline, say) may be readable later: don't keep that answer.
    got = read(url).catch(() => {
      known.delete(url);
      return null;
    });
    known.set(url, got);
    if (known.size > 100) known.delete(known.keys().next().value!);
  }
  return got;
}

/** The colours of this song's cover, or null (no cover, or not read yet). */
function useCoverColors(t: Track | null): CoverColors | null {
  const a = api.value;
  const v = coverVersion.value;
  const base = t && a ? a.coverFor(t) : null;
  const url = base && v && t && t.id > 0 ? `${base}&v=${v}` : base;
  const [got, setGot] = useState<CoverColors | null>(null);
  useEffect(() => {
    let on = true;
    // Until the new cover is read the last one's colours stay, so they change once, not twice.
    if (!url) setGot(null);
    else void colorsOf(url).then((c) => on && setGot(c));
    return () => {
      on = false;
    };
  }, [url]);
  return got;
}

/**
 * This song's cover colours for the current theme (`look` is null without a
 * cover), and the four colours its visual is drawn in: from the cover, else the theme's.
 */
export function useCoverLook(t: Track | null): { look: CoverLook | null; light: boolean; vis: string[] } {
  const cover = useCoverColors(t);
  const s = settings.value;
  const light = isLight(s.appear, prefersLight.value);
  const theme = themeVars(s.theme, s.themeCustom, light);
  const look = cover && coverLook(cover, light, theme['--ink']);
  return { look, light, vis: look?.vis ?? [theme['--accent'], theme['--accent-ink'], theme['--accent'], theme['--accent-ink']] };
}

/** The CSS variables that put a page in its cover's colours (none: the theme's stay). */
export function coverVars(look: CoverLook | null): Record<string, string> | undefined {
  if (!look) return undefined;
  return {
    '--accent': look.accent,
    '--accent-ink': look.accentInk,
    '--cover-color': look.card,
    '--cover-wash': look.wash,
    // The theme's greys are made for its own background; on the cover's colour, softer text is see-through instead.
    '--ink2': 'color-mix(in srgb, var(--ink) 86%, transparent)',
    '--muted': 'color-mix(in srgb, var(--ink) 74%, transparent)',
  };
}
