import { describe, expect, it } from 'vitest';
import type { ExternalHit, OnlineAbout } from './api';
import { hasAbout, hitTrack, onlineRows } from './info';

const long = 'Harbor Lights - Low Tide (Live at the Pier, Extended Midnight Version) [Official Video]';
const hit: ExternalHit = {
  service: 'youtube',
  id: 'abc',
  title: long,
  artist: 'Harbor Lights',
  duration_ms: 213_000,
  image: 'img',
  url: 'https://www.youtube.com/watch?v=abc',
  embed: null,
};
const about: OnlineAbout = {
  title: long,
  track: 'Low Tide',
  artist: 'Harbor Lights, Mira Okafor',
  channel: 'Pier Sessions',
  album: 'Salt',
  genre: null,
  released: '2024-03-01',
  uploaded: '2024-03-02',
  plays: 1204,
  duration_ms: 213_400,
  description: null,
};

describe('info about a song online', () => {
  it('shows the whole title and what the search found right away', () => {
    expect(onlineRows(hitTrack(hit), null)).toEqual([
      ['Title', long],
      ['Artist', 'Harbor Lights'],
      ['Length', '3:33'],
      ['Found on', 'YouTube'],
    ]);
  });

  it('adds what the page says', () => {
    const rows = Object.fromEntries(onlineRows(hitTrack(hit), about));
    expect(rows).toMatchObject({ Title: long, Song: 'Low Tide', Artist: 'Harbor Lights, Mira Okafor', 'Uploaded by': 'Pier Sessions', Album: 'Salt', Uploaded: '2024-03-02' });
    expect(rows).not.toHaveProperty('Genre');
  });

  it("doesn't repeat the channel when it is the artist", () => {
    const rows = Object.fromEntries(onlineRows(hitTrack(hit), { ...about, artist: null, channel: 'Harbor Lights' }));
    expect(rows).not.toHaveProperty('Uploaded by');
  });

  it('never makes something to play or save', () => {
    const t = hitTrack(hit);
    expect(t.id).toBeLessThan(0);
    expect(t.external!.id).toBe('info-youtube-abc');
  });

  it('asks only about pages the server can read', () => {
    expect(hasAbout('https://m.youtube.com/watch?v=x')).toBe(true);
    expect(hasAbout('https://soundcloud.com/a/b')).toBe(true);
    expect(hasAbout('https://notyoutube.com/x')).toBe(false);
    expect(hasAbout('https://open.spotify.com/track/x')).toBe(false);
    expect(hasAbout(null)).toBe(false);
  });
});
