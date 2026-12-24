import { describe, expect, it } from 'vitest';
import type { ExternalHit, NewSong } from './api';
import { DEFAULT_FOLLOW, MAX_AUTO, checkedLine, due, followPrefs, justAdded, likedArtists, matchHit, mergeFeed, pictureIds, releasedLine, withArtist, withLiked, withoutArtist, type FeedItem } from './following';
import { DEFAULT_SETTINGS } from './store';

describe('artists you follow', () => {
  it('starts with no one, looking daily everywhere', () => {
    expect(followPrefs(DEFAULT_SETTINGS)).toEqual(DEFAULT_FOLLOW);
  });

  it('looks now and then, never on every open', () => {
    const p = { ...DEFAULT_FOLLOW, artists: ['Paper Lanterns'] };
    const now = 10 * 24 * 3600_000;
    const feed = (checked: number) => ({ checked, items: [], seen: [], pictures: {} });
    expect(due(now, feed(0), p)).toBe(true);
    expect(due(now, feed(now - 3600_000), p)).toBe(false);
    expect(due(now, feed(now - 25 * 3600_000), p)).toBe(true);
    // A list from before artists' photos.
    expect(due(now, { checked: now, items: [], seen: [] }, p)).toBe(true);
    expect(due(now, feed(0), { ...p, every: 'Only when I refresh' })).toBe(false);
    expect(due(now, feed(0), { ...p, artists: [] })).toBe(false);
  });

  it('says when it last looked', () => {
    expect(checkedLine(1000, 0)).toBe('Not checked yet');
    expect(checkedLine(3 * 3600_000, 0 + 1)).toBe('Checked 3 hours ago');
  });
});

describe('who is on the list', () => {
  const song = (artist: string) => ({ artist, album_artist: null });

  it('adds artists you like, by likes, plays or a few songs', () => {
    const list = [song('Okon'), song('Harbor Lights'), song('Mira Okafor'), song('Mira Okafor'), song('Mira Okafor'), song('Once Only')];
    const got = likedArtists(list, (t) => (t.artist === 'Harbor Lights' ? 9 : 0), (t) => t.artist === 'Okon');
    expect(got).toEqual(['Harbor Lights', 'Okon', 'Mira Okafor']);
  });

  it('never brings back one you hid, and adds no one when turned off', () => {
    const p = withoutArtist({ ...DEFAULT_FOLLOW, artists: ['Okon', 'Harbor Lights'] }, 'okon');
    expect(p.artists).toEqual(['Harbor Lights']);
    expect(withLiked(p, ['Okon', 'Mira Okafor']).artists).toEqual(['Harbor Lights', 'Mira Okafor']);
    expect(withLiked(p, ['Okon', 'Harbor Lights'])).toBe(p);
    expect(withLiked({ ...p, auto: false }, ['Mira Okafor']).artists).toEqual(['Harbor Lights']);
    const back = withArtist(p, 'Okon');
    expect([back.artists, back.hidden]).toEqual([['Harbor Lights', 'Okon'], []]);
  });

  it('stops growing on its own at some point', () => {
    const many = Array.from({ length: 80 }, (_, i) => `Artist ${i}`);
    expect(withLiked(DEFAULT_FOLLOW, many).artists).toHaveLength(MAX_AUTO);
  });

  it('asks right away about an artist just added', () => {
    const f = { checked: 1, items: [], seen: [], asked: ['okon'] };
    const p = { ...DEFAULT_FOLLOW, artists: ['Okon', 'Harbor Lights'] };
    expect(justAdded(p, f)).toEqual(['Harbor Lights']);
    expect(justAdded({ ...p, every: 'Only when I refresh' }, f)).toEqual([]);
  });
});

describe('new releases', () => {
  const now = new Date('2026-12-23T18:00:00').getTime();
  const rel = (title: string, date: string, more: Partial<NewSong> = {}): NewSong => ({
    artist: 'Harbor Lights', title, release: title, kind: 'single', date, duration_ms: 200_000, image: 'deezer-1', url: `https://www.deezer.com/album/${title}`, ...more,
  });
  const item = (song: NewSong, key = song.title): FeedItem => ({ key, artist: song.artist, found: now, song });
  const hit = (title: string, artist: string, duration_ms: number | null = 200_000): ExternalHit => ({
    service: 'youtube', id: title, title, artist, duration_ms, image: null, url: `https://www.youtube.com/watch?v=${title}`, embed: null,
  });

  it('tries every picture a song has', () => {
    const song = rel('Low Tide', '2026-12-18');
    const ext = { ...hit('abc', 'Harbor Lights'), image: 'forgotten' };
    expect(pictureIds({ ...item(song), ext })).toEqual(['deezer-1', 'forgotten', 'yt-abc']);
    expect(pictureIds({ ...item(song), song: undefined, ext: { ...ext, image: 'yt-abc' } })).toEqual(['yt-abc']);
    expect(pictureIds({ ...item(song), song: undefined, ext: { ...ext, service: 'spotify', image: null } })).toEqual([]);
  });

  it('picks the song itself, not a cover, another song or a remix', () => {
    const song = rel('Low Tide (feat. Okon)', '2026-12-18');
    const right = hit('Harbor Lights - Low Tide (Official Video)', 'HarborLightsVEVO', 215_000);
    expect(matchHit(song, [hit('Low Tide', 'Some Cover Band'), hit('Breakwater', 'Harbor Lights'), hit('Low Tide (Remix)', 'Harbor Lights'), hit('Low Tide', 'Harbor Lights', 3_600_000), right])).toBe(right);
    expect(matchHit(song, [])).toBeUndefined();
  });

  it('puts the newest release first, drops old ones, and keeps where a song plays', () => {
    const ext = hit('Low Tide', 'Harbor Lights');
    const old = [{ ...item(rel('Low Tide', '2026-12-01')), found: 5, ext }, item(rel('Long Gone', '2026-01-01'))];
    const got = mergeFeed(old, [item(rel('Low Tide', '2026-12-01')), item(rel('Breakwater', '2026-12-18')), { key: 'n', artist: 'Tiny Act', found: now, ext }], now);
    expect(got.map((x) => x.key)).toEqual(['Breakwater', 'Low Tide', 'n']);
    expect(got[1]).toMatchObject({ found: 5, ext });
  });

  it('lists a song by two of your artists once', () => {
    const a = rel('Low Tide', '2026-12-18');
    expect(mergeFeed([], [item(a, 'a'), item({ ...a, artist: 'Okon' }, 'b')], now)).toHaveLength(1);
  });

  it('says when it came out', () => {
    expect(releasedLine('2026-12-24', now)).toBe('Today');
    expect(releasedLine('2026-12-23', now)).toBe('Today');
    expect(releasedLine('2026-12-22', now)).toBe('Yesterday');
    expect(releasedLine('2026-12-18', now)).toBe('5 days ago');
    expect(releasedLine('2026-12-12', now)).toBe('1 week ago');
    expect(releasedLine('2026-12-02', now)).toBe('3 weeks ago');
  });
});
