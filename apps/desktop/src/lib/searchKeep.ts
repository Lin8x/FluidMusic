// The search you were doing, kept while you look at other pages: going back,
// the Search button and the search box all return to it as you left it. It's
// only in memory, and gone when the profile changes, so a search never shows
// up in another profile or in decoy mode.
import { effect, signal, untracked } from '@preact/signals';
import { active } from './profiles';
import { forgetHistory, go, route, type Route } from './store';

export type SearchRoute = Extract<Route, { name: 'search' }>;

/** The last search page open with words in it, or null after the box was cleared. */
export const lastSearch = signal<SearchRoute | null>(null);

effect(() => {
  const r = route.value;
  if (r.name === 'search') lastSearch.value = r.q?.trim() ? r : null;
});

/** Opens Search with what you were looking for. */
export function openSearch(): void {
  const r = lastSearch.value;
  if (r) go(r, true);
  else go({ name: 'search', q: '' });
}

/** Whose searches these are. */
const who = () => (active.value ? `${active.value.id} ${active.value.mode} ${active.value.preview}` : null);

let was: string | null = null;
effect(() => {
  const now = who();
  // Locked: nobody's yet. The same profile opened again keeps its search.
  if (now === null || now === was) return;
  const first = was === null;
  was = now;
  if (first) return;
  untracked(() => {
    forgetHistory();
    lastSearch.value = null;
  });
});
