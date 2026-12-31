import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { initVault } from './vault';
import * as P from './profiles';
import { albums, conn, health, settings, tracks } from './store';
import { visibleAlbums, visibleTracks } from './library';
import type { Album, Track } from './api';

// Vitest runs from apps/desktop.
const wasm = readFileSync(path.resolve('src/vault-wasm/fluidmusic_vault_bg.wasm'));

const album = (id: number, title: string): Album => ({
  id,
  title,
  album_artist: 'Test Artist',
  album_artist_id: 1,
  year: 2026,
  track_count: 1,
  duration_ms: 1000,
  cover_track_id: id * 10,
});
const track = (id: number, albumId: number): Track => ({
  id,
  album_id: albumId,
  artist_id: 1,
  title: `Song ${id}`,
  artist: 'Test Artist',
  album: null,
  album_artist: null,
  track_no: 1,
  disc_no: 1,
  year: 2026,
  genre: null,
  duration_ms: 1000,
  codec: 'FLAC',
  sample_rate: 44100,
  bit_depth: 16,
  bitrate: 900,
});

beforeAll(async () => {
  await initVault(wasm);
});

beforeEach(() => {
  // A fresh device for every test.
  P.switchProfile();
  for (const p of [...P.profiles.value]) {
    P.choose(p.id);
    if (!P.active.value) P.unlock(p.id, p.lock === 'pin' ? '2468' : 'a long password');
    if (P.active.value) P.removeActiveProfile();
  }
  localStorage.clear();
  conn.value = { url: 'http://fm.test', token: 'fm_' + '0'.repeat(64) };
  health.value = null;
  albums.value = [album(1, 'Salt & Static'), album(2, 'Paper Satellites')];
  tracks.value = [track(11, 1), track(21, 2)];
});

// Checking a PIN is slow on purpose, and a busy machine can take over a second for each try.
describe('profiles', { timeout: 30_000 }, () => {
  it('creates an open profile and keeps its settings encrypted', () => {
    P.createProfile({ name: 'Guest', color: '#3A3A44', photo: null, lock: null });
    expect(P.activeProfile.value?.name).toBe('Guest');
    settings.value = { ...settings.value, theme: 'rose' };
    P.saveNow();
    const stored = localStorage.getItem('fm.profiles') ?? '';
    expect(stored).toContain('Guest');
    expect(stored).not.toContain('rose');
    expect(localStorage.getItem('fm.settings')).toBeNull();
  });

  it('locks and unlocks with a PIN, counting wrong tries', () => {
    P.createProfile({ name: 'Sam', color: '#5E5CE6', photo: null, lock: { kind: 'pin', secret: '2468' } });
    const id = P.active.value!.id;
    P.toggleLike(track(11, 1));
    P.saveNow();
    P.lockNow();
    expect(P.active.value).toBeNull();
    expect(P.unlocking.value).toBe(id);
    const e = P.unlock(id, '1111');
    expect(e?.code).toBe('wrong');
    expect(P.profiles.value[0].failures).toBe(1);
    expect(P.unlock(id, '2468')).toBeNull();
    expect(P.active.value?.mode).toBe('normal');
    expect(P.isLiked(track(11, 1))).toBe(true);
    expect(P.profiles.value[0].failures).toBe(0);
  });

  it('waits after five wrong tries', () => {
    P.createProfile({ name: 'Sam', color: '#5E5CE6', photo: null, lock: { kind: 'pin', secret: '2468' } });
    const id = P.active.value!.id;
    P.lockNow();
    for (let i = 0; i < 4; i++) expect(P.unlock(id, '0000')).toMatchObject({ code: 'wrong', wait_secs: 0 });
    expect(P.unlock(id, '0000')).toMatchObject({ code: 'wrong', wait_secs: 30 });
    expect(P.unlock(id, '2468')).toMatchObject({ code: 'wait' });
  });

  it('decoy mode shows only the chosen albums and keeps its own likes', () => {
    P.createProfile({ name: 'Sam', color: '#5E5CE6', photo: null, lock: { kind: 'pin', secret: '2468' } });
    const id = P.active.value!.id;
    P.toggleLike(track(21, 2));
    P.saveNow();
    expect(() => P.setDecoy('2468')).toThrow();
    P.setDecoy('0000');
    expect(P.decoyOn()).toBe(true);
    const d = P.readDecoyData()!;
    P.writeDecoyData({ ...d, show: { 'http://fm.test': [1] } });

    // Preview: decoy view without locking.
    expect(visibleAlbums.value.length).toBe(2);
    P.startPreview();
    expect(P.inDecoy.value).toBe(true);
    expect(visibleAlbums.value.map((a) => a.title)).toEqual(['Salt & Static']);
    expect(visibleTracks.value.map((t) => t.id)).toEqual([11]);
    expect(P.isLiked(track(21, 2))).toBe(false);
    P.exitPreview();
    expect(visibleAlbums.value.length).toBe(2);
    expect(P.isLiked(track(21, 2))).toBe(true);

    // The real thing: unlock with the decoy PIN.
    P.lockNow();
    expect(P.unlock(id, '0000')).toBeNull();
    expect(P.active.value?.mode).toBe('decoy');
    expect(visibleAlbums.value.map((a) => a.id)).toEqual([1]);
    expect(() => P.setLock(null)).toThrow();
    P.toggleLike(track(11, 1));
    P.saveNow();
    P.lockNow();
    P.unlock(id, '2468');
    expect(P.isLiked(track(11, 1))).toBe(false);
    expect(P.isLiked(track(21, 2))).toBe(true);
  });

  it('changing PIN to password clears decoy mode', () => {
    P.createProfile({ name: 'Sam', color: '#5E5CE6', photo: null, lock: { kind: 'pin', secret: '2468' } });
    P.setDecoy('0000');
    P.setLock({ kind: 'password', secret: 'a long password' });
    expect(P.decoyOn()).toBe(false);
    const id = P.active.value!.id;
    P.lockNow();
    expect(P.unlock(id, '0000')?.code).toBe('wrong');
    expect(P.unlock(id, 'a long password')).toBeNull();
  });

  it('playlists keep order and resolve to library tracks', () => {
    P.createProfile({ name: 'Sam', color: '#5E5CE6', photo: null, lock: null });
    const id = P.createPlaylist('Late night drives', [track(21, 2)]);
    P.addToPlaylist(id, [track(11, 1)]);
    const pl = P.data.value.playlists.find((p) => p.id === id)!;
    expect(P.resolveKeys(pl.tracks, tracks.value).map((t) => t.id)).toEqual([21, 11]);
    P.removeFromPlaylist(id, 0);
    P.renamePlaylist(id, 'Night');
    expect(P.data.value.playlists[0]).toMatchObject({ name: 'Night' });
    expect(P.resolveKeys(P.data.value.playlists[0].tracks, tracks.value).map((t) => t.id)).toEqual([11]);
    const other = P.createPlaylist('Morning');
    const before = P.data.value.playlists;
    const undo = P.deletePlaylist(id);
    expect(P.data.value.playlists.map((p) => p.id)).toEqual([other]);
    // Undo puts it back in its place, once.
    undo();
    undo();
    expect(P.data.value.playlists).toEqual(before);
  });
});

describe('locking after a while away', () => {
  const hide = (hidden: boolean) => {
    Object.defineProperty(document, 'hidden', { value: hidden, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  };
  const awayFor = (min: number) => {
    const now = vi.spyOn(Date, 'now');
    const t = 1_800_000_000_000;
    now.mockReturnValue(t);
    hide(true);
    now.mockReturnValue(t + min * 60_000);
    hide(false);
    now.mockRestore();
    return P.active.value === null;
  };

  it('asks again only with a lock, and only after the time set', () => {
    const stop = P.startAutoLock();
    P.setLockAfter(5);
    P.createProfile({ name: 'A', color: '#5E5CE6', photo: null, lock: null });
    expect(awayFor(600)).toBe(false);
    P.setLock({ kind: 'pin', secret: '2468' });
    expect(awayFor(4)).toBe(false);
    expect(awayFor(5)).toBe(true);
    P.unlock(P.unlocking.value!, '2468');
    P.setLockAfter(0);
    expect(awayFor(600)).toBe(false);
    stop();
  });
});
