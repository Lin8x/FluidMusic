import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { initVault } from './vault';
import * as P from './profiles';
import { conn, privateSession } from './store';
import { SEARCHES_MAX, addSearch, clearSearches, forgetSearch, recentFor, rememberSearch, searches, type SearchEntry } from './searchHistory';

const qs = (l: SearchEntry[]) => l.map((e) => e.q);
const MIN = 60_000;

describe('the list of searches', () => {
  it('puts the newest first and lists the same words once', () => {
    let l = addSearch([], 'Harbor Lights', 0);
    l = addSearch(l, 'mira vale', 5 * MIN);
    l = addSearch(l, '  harbor   lights ', 10 * MIN);
    expect(l).toEqual([
      { q: 'harbor lights', at: 10 * MIN },
      { q: 'mira vale', at: 5 * MIN },
    ]);
  });

  it('replaces a half-typed search with the finished one, but not an old one', () => {
    expect(qs(addSearch(addSearch([], 'harb', 0), 'harbor lights', 5_000))).toEqual(['harbor lights']);
    expect(qs(addSearch(addSearch([], 'harbor', 0), 'harbor lights', 5 * MIN))).toEqual(['harbor lights', 'harbor']);
  });

  it('skips blanks and single letters, and keeps a limited number', () => {
    expect(addSearch([], ' ', 0)).toEqual([]);
    expect(addSearch([], 'a', 0)).toEqual([]);
    let l: SearchEntry[] = [];
    for (let i = 0; i < SEARCHES_MAX + 5; i++) l = addSearch(l, `song ${i}`, i * 2 * MIN);
    expect(l).toHaveLength(SEARCHES_MAX);
  });

  it('shows the last five, or those that fit what is typed', () => {
    const l = ['tidal', 'mira vale', 'harbor lights', 'low tide', 'glass', 'ember'].map((q, i) => ({ q, at: 100 - i }));
    expect(qs(recentFor(l, ''))).toEqual(['tidal', 'mira vale', 'harbor lights', 'low tide', 'glass']);
    expect(qs(recentFor(l, 'Tid'))).toEqual(['tidal', 'low tide']);
    expect(qs(recentFor(l, 'tidal'))).toEqual([]);
  });
});

describe('saving searches', () => {
  beforeAll(async () => {
    await initVault(readFileSync(path.resolve('src/vault-wasm/fluidmusic_vault_bg.wasm')));
  });
  beforeEach(() => {
    privateSession.value = false;
    conn.value = { url: 'http://fm.test', token: 'fm_' + '0'.repeat(64) };
    P.switchProfile();
  });

  it('remembers, forgets one and clears', () => {
    P.createProfile({ name: 'Sam', color: '#5E5CE6', photo: null, lock: null });
    rememberSearch('glass', 0);
    rememberSearch('ember', 2 * MIN);
    rememberSearch('tidal', 4 * MIN);
    expect(qs(searches.value)).toEqual(['tidal', 'ember', 'glass']);
    forgetSearch('ember');
    expect(qs(searches.value)).toEqual(['tidal', 'glass']);
    clearSearches();
    expect(searches.value).toEqual([]);
  });

  it('keeps nothing in a private session or decoy mode', () => {
    P.createProfile({ name: 'Ana', color: '#5E5CE6', photo: null, lock: { kind: 'pin', secret: '2468' } });
    const id = P.active.value!.id;
    rememberSearch('glass', 0);
    privateSession.value = true;
    rememberSearch('ember', 2 * MIN);
    expect(qs(searches.value)).toEqual(['glass']);
    privateSession.value = false;
    P.setDecoy('0000');
    P.lockNow();
    expect(P.unlock(id, '0000')).toBeNull();
    rememberSearch('tidal', 4 * MIN);
    expect(searches.value).toEqual([]);
    expect(P.data.value.searches ?? []).toEqual([]);
  });
});
