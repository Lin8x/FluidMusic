import { beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { initVault } from './vault';
import * as P from './profiles';
import { albums, conn, health, settings, tracks } from './store';
import { discoveryAllowed, mixes, recordPlay, suggestions, tastes } from './discovery';
import type { Track } from './api';

const wasm = readFileSync(path.resolve('src/vault-wasm/fluidmusic_vault_bg.wasm'));

const t = (id: number, album: number, genre: string, artist: string): Track => ({
  id, album_id: album, artist_id: album, title: `Song ${id}`, artist, album: `Album ${album}`, album_artist: artist,
  track_no: 1, disc_no: 1, year: 2026, genre, duration_ms: 1000, codec: 'FLAC', sample_rate: 44100, bit_depth: 16, bitrate: 900,
});

beforeAll(async () => {
  await initVault(wasm);
  localStorage.clear();
  conn.value = { url: 'http://fm.test', token: 'fm_' + '0'.repeat(64) };
  health.value = { ok: true, id: 'srv', name: 'Test', version: '0', onion_address: null, transcoding: true };
  albums.value = [1, 2].map((id) => ({ id, title: `Album ${id}`, album_artist: 'A', album_artist_id: id, year: 2026, track_count: 3, duration_ms: 3000, cover_track_id: id * 10 }));
  tracks.value = [t(10, 1, 'Folk', 'Juniper Vale'), t(11, 1, 'Folk', 'Juniper Vale'), t(12, 1, 'Folk', 'Juniper Vale'), t(20, 2, 'Jazz', 'Ola Brandt Trio'), t(21, 2, 'Jazz', 'Ola Brandt Trio'), t(22, 2, 'Jazz', 'Ola Brandt Trio')];
  P.createProfile({ name: 'Sam', color: '#5E5CE6', photo: null, lock: { kind: 'pin', secret: '2468' } });
});

describe('discovery', () => {
  it('builds mixes and tastes from the library and plays', () => {
    recordPlay(tracks.value[3]);
    recordPlay(tracks.value[3]);
    expect(tastes().genres[0]).toBe('Jazz');
    expect(tastes().artists[0]).toBe('Ola Brandt Trio');
    const names = mixes.value.map((m) => m.name);
    expect(names).toContain('Folk mix');
    expect(names).toContain('Jazz mix');
    expect(names).toContain('Deep cuts');
  });

  it('mixes in suggestions only when allowed, never in decoy mode', () => {
    suggestions.value = [{ id: 'x1', title: 'Midnight Ferry', artist: 'Kestrel Bay', source: 'Jamendo', license: 'CC BY-SA 4.0', duration_ms: 242000, page: null, genres: ['jazz'], because: 'Because you play Jazz', has_cover: false }];
    expect(discoveryAllowed.value).toBe(true);
    const jazz = mixes.value.find((m) => m.name === 'Jazz mix')!;
    expect(jazz.newToYou).toBe(1);
    expect(jazz.tracks.some((x) => x.external?.id === 'x1')).toBe(true);

    settings.value = { ...settings.value, discover: false };
    expect(discoveryAllowed.value).toBe(false);
    expect(mixes.value.find((m) => m.name === 'Jazz mix')!.newToYou).toBe(0);
    settings.value = { ...settings.value, discover: true };

    P.setDecoy('0000');
    P.writeDecoyData({ ...P.readDecoyData()!, show: { srv: [2] } });
    P.startPreview();
    expect(discoveryAllowed.value).toBe(false);
    expect(mixes.value.every((m) => m.newToYou === 0)).toBe(true);
    expect(mixes.value.flatMap((m) => m.tracks).every((x) => x.album_id === 2)).toBe(true);
    P.exitPreview();
  });
});
