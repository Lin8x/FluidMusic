import { describe, expect, it } from 'vitest';
import { watchPlayer } from './watch';
import { suggestionSlots } from './discoveryLevel';
import type { RemotePlayer } from './api';

const state = { track_id: 1, title: 'Low Tide Letters', artist: 'Harbor Lights', position_ms: 0, duration_ms: 1000, playing: true, volume: 1 };
const player = (rev?: number): RemotePlayer => ({ id: 'tv', name: 'Living room', kind: 'tv', state, seen_secs_ago: 0, ...(rev === undefined ? {} : { rev }) });
const tick = () => new Promise<void>((r) => setTimeout(r, 0));

describe('following another device', () => {
  it('long-polls with the last rev on newer servers', async () => {
    const asked: number[] = [];
    let rev = 4;
    const api = {
      player: async () => (await tick(), player(rev)),
      playerAfter: async (_id: string, after: number) => {
        await tick();
        asked.push(after);
        return player(++rev);
      },
    };
    const seen: number[] = [];
    const stop = watchPlayer(api, 'tv', { onState: (p) => seen.push(p.rev!), onGone: () => undefined, sleep: tick });
    for (let i = 0; i < 12; i++) await tick();
    stop();
    expect(asked.slice(0, 3)).toEqual([4, 5, 6]);
    expect(seen.slice(0, 3)).toEqual([4, 5, 6]);
  });

  it('falls back to polling when the server sends no rev', async () => {
    let plain = 0;
    let after = 0;
    const sleeps: number[] = [];
    const api = {
      player: async () => (await tick(), plain++, player()),
      playerAfter: async () => (await tick(), after++, player()),
    };
    const stop = watchPlayer(api, 'tv', { onState: () => undefined, onGone: () => undefined, sleep: async (ms) => (sleeps.push(ms), tick()), pollMs: 2000 });
    for (let i = 0; i < 12; i++) await tick();
    stop();
    expect(plain).toBeGreaterThan(1);
    expect(after).toBe(0);
    expect(sleeps.every((s) => s === 2000)).toBe(true);
  });

  it('gives up after the player stops answering twice', async () => {
    let gone = 0;
    const api = {
      player: async () => {
        await tick();
        throw new Error('404');
      },
      playerAfter: async () => player(1),
    };
    watchPlayer(api, 'tv', { onState: () => undefined, onGone: () => gone++, sleep: tick });
    for (let i = 0; i < 12; i++) await tick();
    expect(gone).toBe(1);
  });
});

describe('discovery levels', () => {
  it('spaces suggestions by level', () => {
    expect(suggestionSlots(12, 10, 'Off')).toEqual([]);
    expect(suggestionSlots(12, 10, 'A little')).toEqual([7, 14]);
    expect(suggestionSlots(12, 10, 'Balanced')).toEqual([4, 8, 12, 16]);
    expect(suggestionSlots(6, 10, 'Lots')).toEqual([2, 4, 6, 8, 10, 12]);
    expect(suggestionSlots(2, 10, 'Balanced')).toEqual([4]);
    expect(suggestionSlots(12, 0, 'Lots')).toEqual([]);
  });
});
