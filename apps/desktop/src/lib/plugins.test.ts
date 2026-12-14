import { describe, expect, it } from 'vitest';
import type { PluginView } from './api';
import { importKeys, isLink, pluginStatus } from './plugins';
import { withService } from './services';
import { DEFAULT_SETTINGS } from './store';

const plugin = (o: Partial<PluginView> = {}): PluginView => ({
  id: 'demo',
  name: 'Demo',
  by: 'Sam',
  version: '1.0.0',
  kind: 'Source',
  about: 'Songs from a made-up site.',
  perms: ['Network: music.example.org only'],
  reviewed: true,
  installed: true,
  on: true,
  crashes: 0,
  error: null,
  settings: [],
  color: '#30B0C7',
  ...o,
});

describe('plugins', () => {
  it('says why a plugin is off, waiting or on', () => {
    expect(pluginStatus(plugin()).kind).toBe('ok');
    expect(pluginStatus(plugin({ on: false })).text).toBe('Off');
    expect(pluginStatus(plugin({ on: false, crashes: 3, error: 'took too long' })).kind).toBe('err');
    expect(pluginStatus(plugin({ settings: [{ key: 'url', label: 'Address', secret: false, help: null, value: null, set: false }] })).kind).toBe('wait');
  });

  it('only sends Spotify and SoundCloud keys that are on and complete', () => {
    expect(importKeys(DEFAULT_SETTINGS)).toEqual({ spotify: null, soundcloud: null });
    const s = withService(DEFAULT_SETTINGS, 'spotify', (p) => ({ ...p, added: true, on: true, clientId: ' id ', clientSecret: 'secret' }));
    expect(importKeys(s).spotify).toEqual({ client_id: 'id', client_secret: 'secret' });
    const off = withService(s, 'spotify', (p) => ({ ...p, on: false }));
    expect(importKeys(off).spotify).toBeNull();
  });

  it('knows a pasted link', () => {
    expect(isLink('https://www.deezer.com/playlist/123')).toBe(true);
    expect(isLink('http://example.org/x')).toBe(false);
    expect(isLink('harbor lights')).toBe(false);
  });
});
