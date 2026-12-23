// Recent searches: what you typed in the search box, newest first. They're
// saved encrypted with the profile on this device only: they don't sync, and
// nothing is kept in decoy mode or a private session.
//
//   "searches": [{ "q", "at" }]
//
// The phone apps follow the same rules (SearchHistory.kt, SearchHistory.swift).
import { computed } from '@preact/signals';
import { active, data, inDecoy, replaceData } from './profiles';
import { privateSession } from './store';

export interface SearchEntry {
  q: string;
  /** When it was last searched, in milliseconds since 1970. */
  at: number;
}

export const SEARCHES_MAX = 200;
/** How many the search box lists. */
export const RECENT_SHOWN = 5;
/** A search counts once you stop typing for this long, press Enter or leave the page. */
export const SETTLE_MS = 2000;
/** Typing more of the newest search within this time replaces it ("daft", then "daft punk"). */
const SAME_SEARCH_MS = 60_000;

const clean = (s: string) => s.trim().replace(/\s+/g, ' ').slice(0, 200);
const key = (s: string) => clean(s).toLowerCase();

/** Puts a search first. The same words again move up instead of being listed twice. */
export function addSearch(list: SearchEntry[], typed: string, at: number): SearchEntry[] {
  const q = clean(typed);
  if (q.length < 2) return list;
  const k = key(q);
  const newest = list[0];
  const rest = newest && at - newest.at < SAME_SEARCH_MS && k.startsWith(key(newest.q)) ? list.slice(1) : list;
  return [{ q, at }, ...rest.filter((e) => key(e.q) !== k)].slice(0, SEARCHES_MAX);
}

/** The newest searches, or while you type, those with a word that starts that way. */
export function recentFor(list: SearchEntry[], typed: string, n = RECENT_SHOWN): SearchEntry[] {
  const k = key(typed);
  return list.filter((e) => !k || (key(e.q) !== k && ` ${key(e.q)}`.includes(` ${k}`))).slice(0, n);
}

/** The searches the UI shows (none in decoy mode). */
export const searches = computed<SearchEntry[]>(() => (inDecoy.value ? [] : (data.value.searches ?? [])));

const canChange = () => active.value?.mode === 'normal' && !active.value.preview;

export function rememberSearch(q: string, at = Date.now()): void {
  if (!canChange() || privateSession.value) return;
  const was = data.value.searches ?? [];
  const now = addSearch(was, q, at);
  if (now !== was) replaceData({ ...data.value, searches: now });
}

export function forgetSearch(q: string): void {
  if (canChange()) replaceData({ ...data.value, searches: (data.value.searches ?? []).filter((e) => e.q !== q) });
}

export function clearSearches(): void {
  if (canChange()) replaceData({ ...data.value, searches: [] });
}
