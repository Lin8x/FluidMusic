import { describe, expect, it } from 'vitest';
import { looksLikeToken, planListenBatches, sendListens, toListen } from './listenbrainz';
import type { HistoryEntry } from './history';

const play = (id: string, at: number, over: Partial<HistoryEntry> = {}): HistoryEntry => ({
  id,
  track_id: 1,
  title: 'Low Tide Letters',
  artist: 'Harbor Lights',
  album: 'Salt & Static',
  at,
  ms_played: 60_000,
  ...over,
});

describe('ListenBrainz listens', () => {
  it('turns a play into a listen in seconds, with the song length when known', () => {
    expect(toListen(play('a', 1_700_000_000_999), 257_000)).toEqual({
      listened_at: 1_700_000_000,
      track: 'Low Tide Letters',
      artist: 'Harbor Lights',
      album: 'Salt & Static',
      duration_ms: 257_000,
    });
    expect(toListen(play('b', 1000, { album: null }))).toEqual({ listened_at: 1, track: 'Low Tide Letters', artist: 'Harbor Lights' });
    expect(toListen(play('c', 1000, { artist: null }))).toBeNull();
  });

  it('batches the queue oldest first, and drops plays that are gone or unnamed', () => {
    const history = Array.from({ length: 250 }, (_, i) => play(`p${i}`, (250 - i) * 1000));
    history.push(play('nameless', 5, { title: '  ' }));
    const queue = [...history.map((e) => e.id), 'deleted', 'p3'];
    const plan = planListenBatches(queue, history, (id) => (id === 1 ? 200_000 : null), 100);
    expect(plan.batches.map((b) => b.listens.length)).toEqual([100, 100, 50]);
    expect(plan.batches[0].ids[0]).toBe('p249'); // the oldest play
    expect(plan.batches[0].listens[0].listened_at).toBe(1);
    expect(plan.batches[2].ids.at(-1)).toBe('p0');
    expect(plan.batches[0].listens[0].duration_ms).toBe(200_000);
    expect(plan.drop.sort()).toEqual(['deleted', 'nameless']);
    // Each id is sent once even if it's queued twice.
    expect(plan.batches.flatMap((b) => b.ids).filter((x) => x === 'p3')).toHaveLength(1);
  });

  it('sends batch by batch and stops at the first failure', async () => {
    const history = Array.from({ length: 250 }, (_, i) => play(`p${i}`, (i + 1) * 1000));
    const sent: number[] = [];
    let calls = 0;
    const api = {
      listenbrainzSubmit: async (b: { token: string; listens: unknown[] }) => {
        if (++calls === 2) throw new Error('ListenBrainz didn’t answer');
        expect(b.token).toBe('made-up-token-1234');
        sent.push(b.listens.length);
        return { sent: b.listens.length, lookups: [{ at: 1, to: 'listenbrainz.org', what: `${b.listens.length} listen(s)` }] };
      },
    };
    const lookups: string[] = [];
    const r = await sendListens(api, 'made-up-token-1234', [...history.map((e) => e.id), 'gone'], history, [{ id: 1, duration_ms: 200_000 }], (l) =>
      lookups.push(...l.map((x) => x.what)),
    );
    expect(sent).toEqual([100]);
    expect(r.sent).toBe(100);
    expect(r.error).toBe('ListenBrainz didn’t answer');
    // The first batch and the gone id leave the queue; the rest wait.
    expect(r.done).toHaveLength(101);
    expect(r.done).toContain('gone');
    expect(lookups).toEqual(['100 listen(s)']);
  });

  it('checks the token shape like the server does', () => {
    expect(looksLikeToken('abcd-1234-efgh')).toBe(true);
    expect(looksLikeToken('short')).toBe(false);
    expect(looksLikeToken('has spaces in it')).toBe(false);
  });
});
