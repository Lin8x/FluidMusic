import { describe, expect, it } from 'vitest';
import { emptyClock, merge, mergeEpisodes, stamp, type SyncedData } from './merge';
import { emptyData, type PodcastSub, type SavedStation } from './profiles';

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

const station = (uuid: string, name: string, added_at: number): SavedStation => ({
  uuid,
  name,
  tags: ['jazz'],
  country: 'Nowhere',
  codec: 'MP3',
  bitrate: 128,
  homepage: null,
  added_at,
});
const show = (feed: string, title: string, added_at: number): PodcastSub => ({ feed, title, author: 'Made-up Media', added_at });

describe('merge: radio, podcasts and episodes', () => {
  it('unions stations from both devices, newest added first', () => {
    const a = base();
    const b = base();
    a.stations = [station('u1', 'Harbor FM', 10)];
    a.clock.stations = { u1: 10 };
    b.stations = [station('u2', 'Lantern Jazz', 20)];
    b.clock.stations = { u2: 20 };
    expect(merge(a, b).stations!.map((s) => s.uuid)).toEqual(['u2', 'u1']);
    expect(merge(b, a).stations!.map((s) => s.uuid)).toEqual(['u2', 'u1']);
  });

  it('keeps a removal unless the station is added again later', () => {
    const a = base();
    const b = base();
    a.stations = [station('u1', 'Harbor FM', 10)];
    a.clock.stations = { u1: 10 };
    b.stations = [];
    b.clock.stations = { u1: -15 };
    expect(merge(a, b).stations).toEqual([]);
    expect(merge(b, a).stations).toEqual([]);
    expect(merge(a, b).clock.stations).toEqual({ u1: -15 });
    // Added again later on device A.
    a.stations = [station('u1', 'Harbor FM', 30)];
    a.clock.stations = { u1: 30 };
    expect(merge(a, b).stations!.map((s) => s.uuid)).toEqual(['u1']);
    expect(merge(b, a).stations!.map((s) => s.uuid)).toEqual(['u1']);
  });

  it('a removal wins a tie, and the newer copy of an edited item wins', () => {
    const a = base();
    const b = base();
    a.stations = [station('u1', 'Harbor FM', 10)];
    a.clock.stations = { u1: 15 };
    b.clock.stations = { u1: -15 };
    expect(merge(a, b).stations).toEqual([]);
    expect(merge(b, a).stations).toEqual([]);
    b.stations = [station('u1', 'Harbor FM 2', 10)];
    b.clock.stations = { u1: 16 };
    expect(merge(a, b).stations![0].name).toBe('Harbor FM 2');
    expect(merge(b, a).stations![0].name).toBe('Harbor FM 2');
  });

  it('merges followed podcasts by feed, like stations', () => {
    const a = base();
    const b = base();
    a.podcasts = [show('https://feeds.example/one', 'Tide Tables', 5), show('https://feeds.example/two', 'Night Shift', 6)];
    a.clock.podcasts = { 'https://feeds.example/one': 5, 'https://feeds.example/two': 6 };
    b.podcasts = [show('https://feeds.example/three', 'Copper Wire Talks', 7)];
    b.clock.podcasts = { 'https://feeds.example/three': 7, 'https://feeds.example/two': -8 };
    expect(merge(a, b).podcasts!.map((p) => p.title)).toEqual(['Copper Wire Talks', 'Tide Tables']);
    expect(merge(b, a).podcasts!.map((p) => p.title)).toEqual(['Copper Wire Talks', 'Tide Tables']);
  });

  it('works with data from versions without radio or podcasts', () => {
    const a = base();
    const b = base();
    a.stations = [station('u1', 'Harbor FM', 10)];
    a.clock.stations = { u1: 10 };
    const m = merge(a, b);
    expect(m.stations!.map((s) => s.uuid)).toEqual(['u1']);
    expect(m.podcasts).toEqual([]);
    expect(m.episodes).toEqual({});
  });

  it('takes the newest episode progress', () => {
    const k1 = 'https://feeds.example/one|ep-1';
    const k2 = 'https://feeds.example/one|ep-2';
    const k3 = 'https://feeds.example/one|ep-3';
    const a = { [k1]: { pos_s: 120, done: false, at: 100 }, [k2]: { pos_s: 50, done: false, at: 300 } };
    const b = { [k1]: { pos_s: 600, done: true, at: 200 }, [k2]: { pos_s: 900, done: false, at: 250 }, [k3]: { pos_s: 5, done: false, at: 1 } };
    const m = mergeEpisodes(a, b);
    expect(m[k1]).toEqual({ pos_s: 600, done: true, at: 200 });
    expect(m[k2]).toEqual({ pos_s: 50, done: false, at: 300 });
    expect(m[k3]).toEqual({ pos_s: 5, done: false, at: 1 });
    expect(mergeEpisodes(b, a)).toEqual(m);
    // Ties: done first, then the furthest position.
    expect(mergeEpisodes({ [k1]: { pos_s: 10, done: true, at: 5 } }, { [k1]: { pos_s: 90, done: false, at: 5 } })[k1].done).toBe(true);
    expect(mergeEpisodes({ [k1]: { pos_s: 10, done: false, at: 5 } }, { [k1]: { pos_s: 90, done: false, at: 5 } })[k1].pos_s).toBe(90);
  });

  it('stamps added and removed stations and podcasts', () => {
    const before = emptyData();
    const after = { ...emptyData(), stations: [station('u1', 'Harbor FM', 1)], podcasts: [show('https://feeds.example/one', 'Tide Tables', 1)] };
    let c = stamp(emptyClock(), before, after, 100);
    expect(c.stations).toEqual({ u1: 100 });
    expect(c.podcasts).toEqual({ 'https://feeds.example/one': 100 });
    c = stamp(c, after, { ...after, stations: [] }, 200);
    expect(c.stations).toEqual({ u1: -200 });
    expect(c.podcasts).toEqual({ 'https://feeds.example/one': 100 });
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
