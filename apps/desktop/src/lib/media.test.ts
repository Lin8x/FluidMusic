import { beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { initVault } from './vault';
import * as P from './profiles';
import { conn, health } from './store';
import { favourites, radioAllowed, stationTrack, toggleFavourite } from './radio';
import { episodeTrack, podcastsAllowed, subscriptions } from './podcasts';
import { lyricsOnline } from './lyrics';
import { isLibraryTrack, publishedMs, type Station } from './api';

const wasm = readFileSync(path.resolve('src/vault-wasm/fluidmusic_vault_bg.wasm'));

const st: Station = {
  id: 'abc',
  uuid: 'uuid-1',
  name: 'Harbor FM',
  tags: ['jazz', 'lo-fi'],
  country: 'Nowhere',
  codec: 'MP3',
  bitrate: 128,
  homepage: null,
  image: null,
};

beforeAll(async () => {
  await initVault(wasm);
  localStorage.clear();
  conn.value = { url: 'http://fm.test', token: 'fm_' + '0'.repeat(64) };
  health.value = { ok: true, id: 'srv', name: 'Test', version: '0', onion_address: null, transcoding: true };
  P.createProfile({ name: 'Robin', color: '#5E5CE6', photo: null, lock: { kind: 'pin', secret: '1357' } });
});

describe('radio and podcasts in profiles', () => {
  it('turns stations and episodes into playable, non-library tracks', () => {
    const t = stationTrack(st);
    expect(t.radio?.uuid).toBe('uuid-1');
    expect(t.id).toBeLessThan(0);
    expect(isLibraryTrack(t)).toBe(false);
    const e = episodeTrack('https://feeds.example/one', { title: 'Tide Tables', author: 'Made-up Media', description: null, image: null, link: null, episodes: [] }, {
      guid: 'ep-1', id: 'x1', title: 'Pilot', published: 'Mon, 30 Nov 2026 21:00:00 +0000', duration_s: 600, description: null, mime: 'audio/mpeg',
    });
    expect(e.podcast?.guid).toBe('ep-1');
    expect(e.duration_ms).toBe(600_000);
    expect(e.year).toBe(2026);
    expect(e.id).not.toBe(t.id);
  });

  it('reads feed dates', () => {
    expect(publishedMs('Mon, 30 Nov 2026 21:00:00 +0000')).toBe(Date.UTC(2026, 10, 30, 21));
    expect(publishedMs('not a date')).toBeNull();
    expect(publishedMs(null)).toBeNull();
  });

  it('saves favourites with a clock, and keeps them out of decoy mode', () => {
    expect(radioAllowed.value).toBe(true);
    toggleFavourite(st);
    expect(favourites.value.map((s) => s.uuid)).toEqual(['uuid-1']);
    expect(P.data.value.clock?.stations?.['uuid-1']).toBeGreaterThan(0);
    P.updateData((d) => ({ ...d, podcasts: [{ feed: 'https://feeds.example/one', title: 'Tide Tables', author: null, added_at: 1 }] }));
    expect(subscriptions.value.length).toBe(1);
    expect(lyricsOnline.value).toBe(true);

    P.setDecoy('0000');
    P.startPreview();
    expect(radioAllowed.value).toBe(false);
    expect(podcastsAllowed.value).toBe(false);
    expect(lyricsOnline.value).toBe(false);
    expect(favourites.value).toEqual([]);
    expect(subscriptions.value).toEqual([]);
    expect(P.readDecoyData()?.stations ?? []).toEqual([]);
    P.exitPreview();
    expect(favourites.value.length).toBe(1);

    toggleFavourite(st);
    expect(favourites.value).toEqual([]);
    expect(P.data.value.clock?.stations?.['uuid-1']).toBeLessThan(0);
  });
});
