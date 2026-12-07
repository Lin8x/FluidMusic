import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { initVault } from './vault';
import * as P from './profiles';
import { albums, conn, health, privateSession, settings, tracks } from './store';
import { deleteHistoryEverywhere, playCounted, playContinued } from './listening';
import { buildExport } from './exportData';
import type { Album, Track } from './api';

const wasm = readFileSync(path.resolve('src/vault-wasm/fluidmusic_vault_bg.wasm'));

const album: Album = { id: 1, title: 'Salt & Static', album_artist: 'Harbor Lights', album_artist_id: 1, year: 2026, track_count: 1, duration_ms: 1000, cover_track_id: 11 };
const song: Track = {
  id: 11,
  album_id: 1,
  artist_id: 1,
  title: 'Low Tide Letters',
  artist: 'Harbor Lights',
  album: 'Salt & Static',
  album_artist: 'Harbor Lights',
  track_no: 1,
  disc_no: 1,
  year: 2026,
  genre: 'Indie pop',
  duration_ms: 200_000,
  codec: 'FLAC',
  sample_rate: 44100,
  bit_depth: 16,
  bitrate: 900,
};
const station: Track = {
  ...song,
  id: -42,
  album_id: null,
  title: 'Made-up FM',
  radio: { id: 'r1', uuid: 'u1', image: null, homepage: null, country: null, codec: 'MP3', bitrate: 128, tags: [] },
};

beforeAll(async () => {
  await initVault(wasm);
});

beforeEach(() => {
  P.switchProfile();
  for (const p of [...P.profiles.value]) {
    P.choose(p.id);
    if (!P.active.value) P.unlock(p.id, p.lock === 'pin' ? '2468' : 'a long password');
    if (P.active.value) P.removeActiveProfile();
  }
  localStorage.clear();
  privateSession.value = false;
  conn.value = { url: 'http://fm.test', token: 'fm_' + '0'.repeat(64) };
  health.value = null;
  albums.value = [album];
  tracks.value = [song];
});

describe('recording plays', () => {
  it('records a counted play and how long it was heard', () => {
    P.createProfile({ name: 'Sam', color: '#5E5CE6', photo: null, lock: null });
    const id = playCounted(song, 1_000, 31_000)!;
    expect(id).toBeTruthy();
    expect(P.data.value.history).toEqual([
      { id, track_id: 11, title: 'Low Tide Letters', artist: 'Harbor Lights', album: 'Salt & Static', at: 1_000, ms_played: 31_000 },
    ]);
    playContinued(id, 190_000);
    expect(P.data.value.history![0].ms_played).toBe(190_000);
    // Counted plays also feed the mixes.
    expect(Object.values(P.data.value.plays ?? {})).toEqual([1]);
  });

  it('records nothing in a private session, and nothing for radio', () => {
    P.createProfile({ name: 'Sam', color: '#5E5CE6', photo: null, lock: null });
    privateSession.value = true;
    expect(playCounted(song, 1_000, 31_000)).toBeNull();
    expect(P.data.value.history ?? []).toEqual([]);
    expect(P.data.value.plays ?? {}).toEqual({});
    privateSession.value = false;
    expect(playCounted(station, 2_000, 31_000)).toBeNull();
    expect(P.data.value.history ?? []).toEqual([]);
  });

  it('records nothing in decoy mode', () => {
    P.createProfile({ name: 'Sam', color: '#5E5CE6', photo: null, lock: { kind: 'pin', secret: '2468' } });
    const id = P.active.value!.id;
    P.setDecoy('0000');
    P.writeDecoyData({ ...P.readDecoyData()!, show: { 'http://fm.test': [1] } });
    P.lockNow();
    expect(P.unlock(id, '0000')).toBeNull();
    expect(P.active.value?.mode).toBe('decoy');
    expect(playCounted(song, 1_000, 31_000)).toBeNull();
    expect(P.data.value.history ?? []).toEqual([]);
  });

  it('queues listens for ListenBrainz only when a token is set', () => {
    P.createProfile({ name: 'Sam', color: '#5E5CE6', photo: null, lock: null });
    playCounted(song, 1_000, 31_000);
    expect(P.data.value.listenbrainz_queue ?? []).toEqual([]);
    settings.value = { ...settings.value, listenbrainzToken: 'made-up-token-1234' };
    const id = playCounted(song, 2_000, 31_000);
    expect(P.data.value.listenbrainz_queue).toEqual([id]);
  });

  it('deletes history everywhere: empty here, and a clear time that syncs', () => {
    P.createProfile({ name: 'Sam', color: '#5E5CE6', photo: null, lock: null });
    playCounted(song, 1_000, 31_000);
    deleteHistoryEverywhere(5_000);
    expect(P.data.value.history).toEqual([]);
    expect(P.data.value.history_cleared_at).toBe(5_000);
    // A play recorded with a clock behind the clear isn't kept.
    playCounted(song, 4_000, 31_000);
    expect(P.data.value.history).toEqual([]);
  });

  it('exports likes, playlists and history, without the ListenBrainz token', () => {
    P.createProfile({ name: 'Sam', color: '#5E5CE6', photo: null, lock: null });
    settings.value = { ...settings.value, listenbrainzToken: 'made-up-token-1234' };
    P.toggleLike(song);
    P.createPlaylist('Road trip', [song]);
    playCounted(song, 1_000, 31_000);
    const out = buildExport(P.data.value, tracks.value, 'Sam');
    const json = JSON.stringify(out);
    expect(json).not.toContain('made-up-token-1234');
    expect(out.likes[0]).toMatchObject({ title: 'Low Tide Letters', artist: 'Harbor Lights' });
    expect(out.playlists[0]).toMatchObject({ name: 'Road trip' });
    expect(out.history).toHaveLength(1);
    expect(out).toHaveProperty('stations');
    expect(out).toHaveProperty('episodes');
  });

  it("doesn't copy the ListenBrainz token into a new decoy", () => {
    P.createProfile({ name: 'Sam', color: '#5E5CE6', photo: null, lock: { kind: 'pin', secret: '2468' } });
    settings.value = { ...settings.value, listenbrainzToken: 'made-up-token-1234' };
    P.setDecoy('0000');
    expect(P.readDecoyData()!.settings.listenbrainzToken).toBe('');
  });
});
