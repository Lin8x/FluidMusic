// Translations. English is the only language for now; to add one, copy
// src/locales/en.ts to src/locales/<code>.ts, translate the values, and add it
// to CATALOGS. Missing keys fall back to English.
import { en, type Key } from '../locales/en';

type Catalog = Partial<Record<Key, string>>;
const CATALOGS: Record<string, Catalog> = { en };

function pickLocale(): string {
  const wanted = typeof navigator === 'undefined' ? ['en'] : navigator.languages ?? [navigator.language];
  for (const l of wanted) {
    const base = l.toLowerCase().split('-')[0];
    if (CATALOGS[base]) return base;
  }
  return 'en';
}

export const locale = pickLocale();

/** The text for `key`, with `{name}` placeholders filled from `vars`. */
export function t(key: Key, vars: Record<string, string | number> = {}): string {
  const s = CATALOGS[locale]?.[key] ?? en[key];
  return s.replace(/\{(\w+)\}/g, (_, k: string) => (k in vars ? String(vars[k]) : `{${k}}`));
}
