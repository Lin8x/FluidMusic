import { describe, expect, it, vi } from 'vitest';
import { Api, ApiError, normaliseUrl } from './api';

const conn = { url: 'http://fm.test:8920', token: 'fm_' + 'a'.repeat(64) };

describe('api', () => {
  it('normalises addresses', () => {
    expect(normaliseUrl('fluid.home.lan:8920/')).toBe('http://fluid.home.lan:8920');
    expect(normaliseUrl('https://x.example/music//')).toBe('https://x.example/music');
    expect(normaliseUrl('  ')).toBe('');
    expect(normaliseUrl('http://')).toBe('');
  });

  it('sends the bearer token and parses JSON', async () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ tracks: 1 }), { status: 200 }));
    const api = new Api(conn, f as unknown as typeof fetch);
    expect(await api.stats()).toEqual({ tracks: 1 });
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('http://fm.test:8920/api/stats');
    expect((init.headers as Record<string, string>).Authorization).toBe(`Bearer ${conn.token}`);
  });

  it('turns errors into ApiError', async () => {
    const api401 = new Api(conn, (async () =>
      new Response(JSON.stringify({ error: 'missing or invalid token' }), { status: 401 })) as unknown as typeof fetch);
    await expect(api401.stats()).rejects.toMatchObject({ status: 401, message: 'missing or invalid token' });
    const down = new Api(conn, (async () => {
      throw new TypeError('network');
    }) as unknown as typeof fetch);
    const err = await down.stats().catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err.status).toBe(0);
  });

  it('builds media URLs', () => {
    const api = new Api(conn);
    expect(api.streamUrl(7)).toBe(`http://fm.test:8920/api/tracks/7/stream?token=${conn.token}`);
    expect(api.streamUrl(7, 'Normal')).toContain('format=opus&bitrate=160');
    expect(api.streamUrl(7, 'Normal', false)).not.toContain('format=');
    expect(api.coverUrl(3)).toBe(`http://fm.test:8920/api/tracks/3/cover?token=${conn.token}`);
    expect(api.search.toString()).toBeTruthy();
  });
});

describe('empty responses', () => {
  it('treats 201 and 204 without a body as success', async () => {
    for (const status of [201, 204]) {
      const api = new Api(conn, (async () => new Response(null, { status })) as unknown as typeof fetch);
      await expect(api.pairAnswer('ABCD-EFGH', 'x')).resolves.toBeUndefined();
      await expect(api.syncAddDevice('s', 'd', 1, { id: 'n', name: 'n', public_key: 'p', wrapped_key: 'w' })).resolves.toBeUndefined();
    }
  });

  // Same words as the Android and iPhone apps.
  it('says why an online song does not play', async () => {
    const answers = (status: number, body: string) => new Api(conn, (async () => new Response(body, { status })) as unknown as typeof fetch);
    expect(await answers(206, 'xx').whyNotPlaying('yt-abc_DEF-123')).toBeNull();
    expect(await answers(502, '{"error":"YouTube took too long"}').whyNotPlaying('yt-abc_DEF-123')).toBe('YouTube took too long');
    expect(await answers(502, '<html>').whyNotPlaying('yt-abc_DEF-123')).toBe('your server answered 502');
    expect(await answers(404, '{"error":"song not found"}').whyNotPlaying('yt-abc_DEF-123')).toBe('your server needs an update to play YouTube songs');
    expect(await answers(404, '').whyNotPlaying('4f2a')).toBe('your server no longer has its link. Search for it again');
    const down = new Api(conn, (async () => {
      throw new TypeError('network');
    }) as unknown as typeof fetch);
    expect(await down.whyNotPlaying('4f2a')).toBe("can't reach your server");
  });
});
