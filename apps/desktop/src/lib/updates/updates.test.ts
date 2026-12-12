import { describe, expect, it } from 'vitest';
import { checkDue, compareVersions, DAY, migratePrefs, nextCheckIn, shouldPrompt } from './schedule';
import { restoreSnapshot, runStartupMigrations, takeSnapshot } from './snapshot';
import { t } from '../i18n';

class MemStore implements Storage {
  private m = new Map<string, string>();
  get length() {
    return this.m.size;
  }
  clear() {
    this.m.clear();
  }
  getItem(k: string) {
    return this.m.get(k) ?? null;
  }
  key(i: number) {
    return [...this.m.keys()][i] ?? null;
  }
  removeItem(k: string) {
    this.m.delete(k);
  }
  setItem(k: string, v: string) {
    this.m.set(k, v);
  }
}

describe('update schedule', () => {
  const now = 1_800_000_000_000;
  it('checks once a day while the app is open, or never when switched off', () => {
    expect(checkDue(now, null, true)).toBe(true);
    expect(checkDue(now, now - DAY + 1000, true)).toBe(false);
    expect(checkDue(now, now - DAY, true)).toBe(true);
    expect(checkDue(now, now + 1000, true)).toBe(true);
    expect(checkDue(now, null, false)).toBe(false);
  });
  it('waits a few seconds after start, then a day', () => {
    expect(nextCheckIn(now, null, true)).toBe(5000);
    expect(nextCheckIn(now, now - 1000, true)).toBe(DAY - 1000);
    expect(nextCheckIn(now, null, false)).toBeNull();
  });
  it('asks about each version once, and always after Check for updates', () => {
    expect(shouldPrompt('0.2.0', null, false)).toBe(true);
    expect(shouldPrompt('0.2.0', '0.2.0', false)).toBe(false);
    expect(shouldPrompt('0.3.0', '0.2.0', false)).toBe(true);
    expect(shouldPrompt('0.2.0', '0.2.0', true)).toBe(true);
  });
  it('turns older update settings into the one switch', () => {
    expect(migratePrefs({ auto: true, interval: 'weekly', lastCheck: 5 } as never)).toEqual({ auto: true, lastCheck: 5, prompted: null });
    expect(migratePrefs({ auto: true, interval: 'manual' } as never).auto).toBe(false);
    expect(migratePrefs({ auto: false } as never).auto).toBe(false);
    expect(migratePrefs({}).auto).toBe(true);
  });
  it('compares versions like semver', () => {
    expect(compareVersions('1.0.0', '0.9.9')).toBeGreaterThan(0);
    expect(compareVersions('v1.0.0', '1.0.0-beta.1')).toBeGreaterThan(0);
    expect(compareVersions('1.0.0-beta.10', '1.0.0-beta.2')).toBeGreaterThan(0);
    expect(compareVersions('0.1.0', '0.1.0')).toBe(0);
  });
});

describe('snapshots and migrations', () => {
  const cmp = compareVersions;
  it('keeps only FluidMusic data and restores it exactly', () => {
    const s = new MemStore();
    s.setItem('fm.settings', '{"theme":"rose"}');
    s.setItem('other', 'x');
    const snap = takeSnapshot('0.1.0', s);
    expect(Object.keys(snap.data)).toEqual(['fm.settings']);
    s.setItem('fm.settings', 'broken');
    s.setItem('fm.new', 'y');
    restoreSnapshot(snap, s);
    expect(s.getItem('fm.settings')).toBe('{"theme":"rose"}');
    expect(s.getItem('fm.new')).toBeNull();
    expect(s.getItem('other')).toBe('x');
  });
  it('runs new migrations once, in order', async () => {
    const s = new MemStore();
    s.setItem('fm.version', '0.1.0');
    const ran: string[] = [];
    const migrations = [
      { version: '0.1.0', run: () => ran.push('old') },
      { version: '0.2.0', run: () => ran.push('a') },
      { version: '0.3.0', run: () => ran.push('b') },
      { version: '0.4.0', run: () => ran.push('future') },
    ];
    const r = await runStartupMigrations('0.3.0', cmp, async () => null, s, migrations);
    expect(ran).toEqual(['a', 'b']);
    expect(r).toEqual({ from: '0.1.0', ran: ['0.2.0', '0.3.0'] });
    expect(s.getItem('fm.version')).toBe('0.3.0');
    await runStartupMigrations('0.3.0', cmp, async () => null, s, migrations);
    expect(ran).toEqual(['a', 'b']);
  });
  it('rolls back to the snapshot when a migration fails', async () => {
    const s = new MemStore();
    s.setItem('fm.version', '0.1.0');
    s.setItem('fm.settings', 'before');
    const snap = takeSnapshot('0.1.0', s);
    const migrations = [
      {
        version: '0.2.0',
        run: () => {
          s.setItem('fm.settings', 'half-migrated');
          throw new Error('bad data');
        },
      },
    ];
    const r = await runStartupMigrations('0.2.0', cmp, async (from) => (from === '0.1.0' ? snap : null), s, migrations);
    expect(r.rolledBack).toContain('bad data');
    expect(s.getItem('fm.settings')).toBe('before');
  });
});

describe('i18n', () => {
  it('fills placeholders and falls back to English', () => {
    expect(t('updates.available', { version: '1.2.0' })).toBe('FluidMusic 1.2.0 is available');
    expect(t('updates.lastChecked')).toBe('Last checked {when}');
  });
});
