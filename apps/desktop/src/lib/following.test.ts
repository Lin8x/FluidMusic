import { describe, expect, it } from 'vitest';
import { DEFAULT_FOLLOW, checkedLine, due, followPrefs } from './following';
import { DEFAULT_SETTINGS } from './store';

describe('artists you follow', () => {
  it('starts with no one, looking daily everywhere', () => {
    expect(followPrefs(DEFAULT_SETTINGS)).toEqual(DEFAULT_FOLLOW);
  });

  it('looks now and then, never on every open', () => {
    const p = { ...DEFAULT_FOLLOW, artists: ['Paper Lanterns'] };
    const now = 10 * 24 * 3600_000;
    const feed = (checked: number) => ({ checked, items: [], seen: [] });
    expect(due(now, feed(0), p)).toBe(true);
    expect(due(now, feed(now - 3600_000), p)).toBe(false);
    expect(due(now, feed(now - 25 * 3600_000), p)).toBe(true);
    expect(due(now, feed(0), { ...p, every: 'Only when I refresh' })).toBe(false);
    expect(due(now, feed(0), { ...p, artists: [] })).toBe(false);
  });

  it('says when it last looked', () => {
    expect(checkedLine(1000, 0)).toBe('Not checked yet');
    expect(checkedLine(3 * 3600_000, 0 + 1)).toBe('Checked 3 hours ago');
  });
});
