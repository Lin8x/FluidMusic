// Themes and colour maths, ported from the approved mockup (source/data.js)
// so the real app matches it exactly.

export type ThemePart = 'accent' | 'bg' | 'side' | 'card' | 'bar' | 'ink' | 'muted';
export type ThemeColors = Record<ThemePart, string>;
export type Appearance = 'Dark' | 'Light' | 'Match system';

export interface Theme {
  id: string;
  n: string;
  c: ThemeColors;
}

export const THEMES: Theme[] = [
  { id: 'fluid', n: 'Fluid', c: { accent: '#7A5CFF', bg: '#141416', side: '#1B1B1F', card: '#1F1F23', bar: '#1C1C20', ink: '#F5F5F7', muted: '#98989F' } },
  { id: 'midnight', n: 'Midnight', c: { accent: '#1F8BFF', bg: '#050507', side: '#0D0D11', card: '#15151B', bar: '#0F0F14', ink: '#F5F5F7', muted: '#9A9AA6' } },
  { id: 'aurora', n: 'Aurora', c: { accent: '#14C8A2', bg: '#0E1715', side: '#13201D', card: '#182824', bar: '#14211E', ink: '#F1F7F5', muted: '#93A8A2' } },
  { id: 'ember', n: 'Ember', c: { accent: '#FF5722', bg: '#17120F', side: '#1F1814', card: '#251D18', bar: '#1E1713', ink: '#F8F3EF', muted: '#A89A90' } },
  { id: 'rose', n: 'Rose', c: { accent: '#FF2D72', bg: '#170F13', side: '#1F141A', card: '#26181F', bar: '#1E1419', ink: '#F8F1F4', muted: '#AB959F' } },
  { id: 'graphite', n: 'Graphite', c: { accent: '#A3A3B4', bg: '#121212', side: '#181818', card: '#1E1E1E', bar: '#191919', ink: '#F2F2F2', muted: '#A0A0A0' } },
];

export const THEME_PARTS: [ThemePart, string][] = [
  ['accent', 'Accent'],
  ['bg', 'Background'],
  ['side', 'Sidebar and menus'],
  ['card', 'Cards'],
  ['bar', 'Player bar'],
  ['ink', 'Text'],
  ['muted', 'Secondary text'],
];

export const APPEARANCES: Appearance[] = ['Dark', 'Light', 'Match system'];

const LIGHT = { bg: '#F2F2F7', side: '#FFFFFF', card: '#FFFFFF', bar: '#FFFFFF', ink: '#1C1C1E', muted: '#6E6E73' };

/** True for `#rrggbb`. */
export function isHex(s: string): boolean {
  return /^#[0-9a-fA-F]{6}$/.test(s);
}

/** Linear mix of two `#rrggbb` colours; t=0 gives `hex`, t=1 gives `to`. */
export function mix(hex: string, to: string, t: number): string {
  const a = parseInt(hex.slice(1), 16);
  const b = parseInt(to.slice(1), 16);
  const ch = (shift: number) => Math.round(((a >> shift) & 255) * (1 - t) + ((b >> shift) & 255) * t);
  const n = (1 << 24) + (ch(16) << 16) + (ch(8) << 8) + ch(0);
  return '#' + n.toString(16).slice(1).toUpperCase();
}

export function themeColors(themeId: string, custom: Partial<ThemeColors> = {}): ThemeColors {
  const base = (THEMES.find((t) => t.id === themeId) ?? THEMES[0]).c;
  const clean: Partial<ThemeColors> = {};
  for (const [k, v] of Object.entries(custom)) if (v && isHex(v)) clean[k as ThemePart] = v;
  return { ...base, ...clean };
}

/** Resolves "Match system" using the OS preference. */
export function isLight(appearance: Appearance, prefersLight: boolean): boolean {
  return appearance === 'Light' || (appearance === 'Match system' && prefersLight);
}

/** CSS custom properties for a theme, as a map. */
export function themeVars(
  themeId: string,
  custom: Partial<ThemeColors>,
  light: boolean,
): Record<string, string> {
  const c = themeColors(themeId, custom);
  if (light) {
    return {
      '--accent': c.accent,
      '--accent-ink': mix(c.accent, '#000000', 0.18),
      '--bg': LIGHT.bg,
      '--side': LIGHT.side,
      '--panel': '#F7F7FA',
      '--card': LIGHT.card,
      '--ctl': '#E8E8ED',
      '--bar': LIGHT.bar,
      '--line': '#E3E3E8',
      '--line2': '#D1D1D6',
      '--ink': LIGHT.ink,
      '--ink2': '#3A3A3C',
      '--muted': LIGHT.muted,
      '--hover': 'rgba(0,0,0,.06)',
      '--overlay': 'rgba(0,0,0,.25)',
      'color-scheme': 'light',
    };
  }
  return {
    '--accent': c.accent,
    '--accent-ink': mix(c.accent, '#FFFFFF', 0.22),
    '--bg': c.bg,
    '--side': c.side,
    '--panel': mix(c.bg, c.side, 0.5),
    '--card': c.card,
    '--ctl': mix(c.card, '#FFFFFF', 0.05),
    '--bar': c.bar,
    '--line': mix(c.card, '#FFFFFF', 0.06),
    '--line2': mix(c.card, '#FFFFFF', 0.13),
    '--ink': c.ink,
    '--ink2': mix(c.ink, c.muted, 0.45),
    '--muted': c.muted,
    '--hover': 'rgba(255,255,255,.08)',
    '--overlay': 'rgba(0,0,0,.55)',
    'color-scheme': 'dark',
  };
}

// HSL helpers for the colour editor (also used by the TV app's HSL editor).
export function hexToHsl(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  const r = ((n >> 16) & 255) / 255;
  const g = ((n >> 8) & 255) / 255;
  const b = (n & 255) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, Math.round(l * 100)];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h *= 60;
  return [Math.round(h), Math.round(s * 100), Math.round(l * 100)];
}

export function hslToHex(h: number, s: number, l: number): string {
  const sat = Math.min(100, Math.max(0, s)) / 100;
  const lig = Math.min(100, Math.max(0, l)) / 100;
  const k = (n: number) => (n + (((h % 360) + 360) % 360) / 30) % 12;
  const a = sat * Math.min(lig, 1 - lig);
  const f = (n: number) => lig - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  const to = (x: number) => Math.round(x * 255).toString(16).padStart(2, '0');
  return ('#' + to(f(0)) + to(f(8)) + to(f(4))).toUpperCase();
}

/** WCAG relative luminance contrast ratio between two colours. */
export function contrast(a: string, b: string): number {
  const lum = (hex: string) => {
    const n = parseInt(hex.slice(1), 16);
    const c = [16, 8, 0].map((s) => {
      const v = ((n >> s) & 255) / 255;
      return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  };
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}
