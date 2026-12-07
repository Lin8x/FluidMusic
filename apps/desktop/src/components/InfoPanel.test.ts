import { describe, expect, it } from 'vitest';
import { draftOf, tagEdit } from './InfoPanel';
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
