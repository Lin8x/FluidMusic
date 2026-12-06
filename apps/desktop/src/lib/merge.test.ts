import { describe, expect, it } from 'vitest';
import { emptyClock, merge, stamp, type SyncedData } from './merge';
import { emptyData } from './profiles';

const base = (): SyncedData => ({
  v: 1,
  settings: emptyData().settings,
  likes: [],
  playlists: [],
  clock: emptyClock(),
  profile: { name: 'Sam', color: '#5E5CE6', photo: null, t: 0 },
});

describe('merge', () => {
  it('keeps likes from both devices and respects later unlikes', () => {
    const a = base();
    const b = base();
    a.likes = ['s|1', 's|2'];
    a.clock.likes = { 's|1': 10, 's|2': 11 };
    b.likes = ['s|3'];
    b.clock.likes = { 's|3': 12, 's|2': -20 }; // b unliked 2 later
    const m = merge(a, b);
    expect(m.likes.sort()).toEqual(['s|1', 's|3']);
    expect(merge(b, a).likes.sort()).toEqual(['s|1', 's|3']);
  });

  it('merges playlists by id; deletes and later edits win', () => {
    const a = base();
    const b = base();
    a.playlists = [{ id: 'p1', name: 'Old name', tracks: [] }, { id: 'p2', name: 'Keep', tracks: [] }];
    a.clock.playlists = { p1: 5, p2: 5 };
    b.playlists = [{ id: 'p1', name: 'New name', tracks: ['s|1'] }, { id: 'p3', name: 'From B', tracks: [] }];
    b.clock.playlists = { p1: 9, p2: -8, p3: 7 };
    const m = merge(a, b);
    expect(m.playlists.map((p) => p.name)).toEqual(['New name', 'From B']);
    expect(merge(b, a).playlists.map((p) => p.id).sort()).toEqual(['p1', 'p3']);
  });

  it('takes the newer settings and profile', () => {
    const a = base();
    const b = base();
    a.settings = { ...a.settings, theme: 'rose' };
    a.clock.settings = 3;
    b.settings = { ...b.settings, theme: 'ember' };
    b.clock.settings = 4;
    b.profile = { ...b.profile, name: 'Sam K', t: 2 };
    a.profile = { ...a.profile, t: 1 };
    const m = merge(a, b);
    expect(m.settings.theme).toBe('ember');
    expect(m.profile.name).toBe('Sam K');
  });

  it('stamps what changed', () => {
    const before = emptyData();
    const after = { ...emptyData(), likes: ['s|1'], playlists: [{ id: 'p', name: 'x', tracks: [] }] };
    let c = stamp(emptyClock(), before, after, 100);
    expect(c.likes['s|1']).toBe(100);
    expect(c.playlists.p).toBe(100);
    c = stamp(c, after, emptyData(), 200);
    expect(c.likes['s|1']).toBe(-200);
    expect(c.playlists.p).toBe(-200);
  });
});

import { linkDeviceId } from './sync';

describe('linking', () => {
  it('gives the same link the same device id', async () => {
    const a = await linkDeviceId({ code: 'K7Q2-M9XD', publicKey: 'pk' });
    expect(a).toMatch(/^[0-9a-f]{32}$/);
    expect(await linkDeviceId({ code: 'K7Q2-M9XD', publicKey: 'pk' })).toBe(a);
    expect(await linkDeviceId({ code: 'K7Q2-M9XE', publicKey: 'pk' })).not.toBe(a);
  });
});

import { migrateServerKeys } from './profiles';

describe('server keys', () => {
  it('moves address-keyed likes, playlists and decoy choices to the server id', () => {
    const d = {
      ...emptyData(),
      likes: ['http://a|1', 'other|2'],
      playlists: [{ id: 'p', name: 'x', tracks: ['http://a|3'] }],
      show: { 'http://a': [5] },
      clock: { likes: { 'http://a|1': 7 }, playlists: {}, settings: 0 },
    };
    const m = migrateServerKeys(d, 'http://a', 'SID')!;
    expect(m.clock?.likes).toEqual({ 'SID|1': 7 });
    expect(m.likes).toEqual(['SID|1', 'other|2']);
    expect(m.playlists[0].tracks).toEqual(['SID|3']);
    expect(m.show).toEqual({ SID: [5] });
    expect(migrateServerKeys(m, 'http://a', 'SID')).toBeNull();
  });
});
