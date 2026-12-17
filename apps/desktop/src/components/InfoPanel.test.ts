import { describe, expect, it } from 'vitest';
import { candidateDraft, choicesFor, draftOf, tagEdit } from './InfoPanel';
import { sourceName } from '../lib/format';
import type { FoundSong } from '../lib/api';
import { destOf, passwordOk } from '../views/ServerAdmin';
import type { Track } from '../lib/api';

const song: Track = {
  id: 1,
  album_id: 1,
  artist_id: 1,
  title: 'Low Tide Letters',
  artist: 'Harbor Lights',
  album: 'Salt & Static',
  album_artist: 'Harbor Lights',
  track_no: 1,
  disc_no: null,
  year: 2026,
  genre: 'Indie pop',
  duration_ms: 1000,
  codec: 'FLAC',
  sample_rate: 44100,
  bit_depth: 16,
  bitrate: 900,
};

describe('tag edits', () => {
  it('sends only what changed; an emptied number is null', () => {
    const base = draftOf(song);
    expect(tagEdit(base, base)).toEqual({});
    expect(tagEdit(base, { ...base, title: ' Low Tide Letters (Live) ', year: '', disc_no: '2' })).toEqual({
      title: 'Low Tide Letters (Live)',
      year: null,
      disc_no: 2,
    });
    expect(() => tagEdit(base, { ...base, track_no: 'one' })).toThrow();
  });
});

const found = (source: string, f: Partial<FoundSong>): FoundSong => ({
  source,
  title: 'Low Tide Letters',
  artist: null,
  album: null,
  album_artist: null,
  year: null,
  track_no: null,
  disc_no: null,
  genre: null,
  duration_ms: null,
  cover: null,
  link: null,
  release: null,
  score: 90,
  ...f,
});

describe('picking details field by field', () => {
  const results = [
    found('YouTube', { artist: 'Harbor Lights VEVO', year: 2025, link: 'https://youtu.be/dQw4w9WgXcQ', from_source: true }),
    found('iTunes', { artist: 'Harbor Lights', album: 'Salt', year: 2026 }),
    found('Deezer', { artist: 'harbor lights', album: 'Salt (Deluxe)' }),
  ];
  it('lists each value once, with who found it, leaving out the current one', () => {
    const base = draftOf(song);
    expect(choicesFor(results, 'artist', base.artist)).toEqual([{ value: 'Harbor Lights VEVO', from: ['YouTube'] }]);
    expect(choicesFor(results, 'album', base.album).map((c) => c.value)).toEqual(['Salt', 'Salt (Deluxe)']);
    expect(choicesFor(results, 'year', '')).toEqual([
      { value: '2025', from: ['YouTube'] },
      { value: '2026', from: ['iTunes'] },
    ]);
    expect(choicesFor(results, 'source', '')).toEqual([{ value: 'https://youtu.be/dQw4w9WgXcQ', from: ['YouTube'] }]);
  });
  it('uses all of one result, keeping what it lacks', () => {
    const d = candidateDraft(results[1], draftOf(song));
    expect(d.album).toBe('Salt');
    expect(d.genre).toBe('Indie pop');
    expect(tagEdit(draftOf(song), d)).toEqual({ album: 'Salt' });
  });
  it('names the source site', () => {
    expect(sourceName('https://www.youtube.com/watch?v=x')).toBe('YouTube');
    expect(sourceName('https://music.youtube.com/watch?v=x')).toBe('YouTube Music');
    expect(sourceName('https://m.soundcloud.com/a/b')).toBe('SoundCloud');
    expect(sourceName('https://artist.bandcamp.com/track/x')).toBe('Bandcamp');
    expect(sourceName('https://example.org/x')).toBe('example.org');
    expect(sourceName('not a link')).toBe('');
  });
});

describe('backup destination form', () => {
  it('builds each kind; blank secrets stay blank (the server keeps the stored ones)', () => {
    expect(destOf({ kind: 'folder', f: { path: ' /backups ' }, path_style: false })).toEqual({ kind: 'folder', path: '/backups' });
    expect(destOf({ kind: 's3', f: { endpoint: 'http://minio.home.lan:9000', region: 'us-east-1', bucket: 'b', access_key: 'k' }, path_style: true })).toEqual({
      kind: 's3',
      endpoint: 'http://minio.home.lan:9000',
      region: 'us-east-1',
      bucket: 'b',
      access_key: 'k',
      secret_key: '',
      prefix: '',
      path_style: true,
    });
    expect(destOf({ kind: 'sftp', f: { host: 'backup.example.org', port: '2222', username: 'sam', path: '/srv' }, path_style: false })).toMatchObject({
      kind: 'sftp',
      port: 2222,
      password: '',
      private_key: '',
    });
  });

  it('checks the 8 to 64 character password rule', () => {
    expect(passwordOk('short')).toBe(false);
    expect(passwordOk('long enough')).toBe(true);
    expect(passwordOk('x'.repeat(65))).toBe(false);
  });
});
