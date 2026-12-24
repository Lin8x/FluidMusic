import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS } from './store';
import { copyQuery, externalRequest, inSearch, onHome, servicesToAdd, usable, withService } from './services';

const base = { ...DEFAULT_SETTINGS };

describe('services', () => {
  it('has the core services and YouTube on, and the ones needing keys waiting to be added', () => {
    for (const id of ['free', 'radio', 'podcasts', 'lyrics', 'details', 'youtube']) expect(usable(base, id)).toBe(true);
    expect(servicesToAdd(base).map((s) => s.id)).toEqual(['spotify', 'soundcloud']);
    expect(externalRequest(base, 'harbor lights')?.youtube).toBe(true);
  });

  it('keeps free music and lyrics on their older switches', () => {
    const off = withService(withService(base, 'free', (p) => ({ ...p, on: false })), 'lyrics', (p) => ({ ...p, on: false }));
    expect(off.discover).toBe(false);
    expect(off.lyricsOnline).toBe(false);
    expect(usable({ ...base, discover: false }, 'free')).toBe(false);
  });

  it('separates search and home', () => {
    const s = withService(base, 'radio', (p) => ({ ...p, search: false }));
    expect(inSearch(s, 'radio')).toBe(false);
    expect(onHome(s, 'radio')).toBe(true);
  });

  it('asks for YouTube at once, and Spotify only with its key', () => {
    let s = withService(base, 'youtube', (p) => ({ ...p, added: true, on: true }));
    expect(externalRequest(s, ' harbor ')).toEqual({ q: 'harbor', youtube: true, spotify: null, soundcloud: null, limit: 30 });
    expect(externalRequest(s, 'harbor', 12, ['spotify'])).toBeNull();
    s = withService(s, 'spotify', (p) => ({ ...p, added: true, on: true }));
    expect(usable(s, 'spotify')).toBe(false);
    s = withService(s, 'spotify', (p) => ({ ...p, clientId: 'id', clientSecret: 'secret' }));
    expect(externalRequest(s, 'harbor')?.spotify).toEqual({ client_id: 'id', client_secret: 'secret' });
    expect(externalRequest(s, 'h')).toBeNull();
  });

  it('finds a copy by artist and title', () => {
    expect(copyQuery({ title: 'Low Tide (Live) [2024]', artist: 'Harbor Lights, Mira Okafor' })).toBe('Harbor Lights Low Tide');
    expect(copyQuery({ title: 'Low Tide', artist: null })).toBe('Low Tide');
  });
});
