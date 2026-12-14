import { describe, expect, it } from 'vitest';
import { SERVICES } from './services';
import { SOURCE_GROUPS, groupOf } from './sourceGroups';

describe('source groups', () => {
  it('puts every service in exactly one group', () => {
    for (const s of SERVICES) {
      expect(SOURCE_GROUPS.filter((g) => g.services.includes(s.id)), s.id).toHaveLength(1);
    }
  });

  it('never lists an id twice', () => {
    const all = SOURCE_GROUPS.flatMap((g) => [...g.services.map((x) => `s:${x}`), ...g.plugins.map((x) => `p:${x}`)]);
    expect(new Set(all).size).toBe(all.length);
  });

  it('finds the group for a plugin and leaves unknown plugins out', () => {
    expect(groupOf('plugin', 'audius')?.id).toBe('free');
    expect(groupOf('service', 'youtube')?.id).toBe('stream');
    expect(groupOf('plugin', 'made-up-plugin')).toBeUndefined();
  });
});
