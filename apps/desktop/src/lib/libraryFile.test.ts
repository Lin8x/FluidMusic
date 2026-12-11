import { describe, expect, it } from 'vitest';
import { addedSummary, fileSummary, isSongName, savedAgo } from './libraryFile';
import type { AddedSong } from './api';

const song = (path: string, duplicate = false): AddedSong => ({ track: null, folder: '/music', path, duplicate });

describe('library file', () => {
  it('says when it was saved', () => {
    const now = 1_000_000_000_000;
    expect(savedAgo(null, now)).toBe('Not saved yet');
    expect(savedAgo(now / 1000 - 5, now)).toBe('Saved just now');
    expect(savedAgo(now / 1000 - 180, now)).toBe('Saved 3 minutes ago');
    expect(savedAgo(now / 1000 - 3600, now)).toBe('Saved 1 hour ago');
  });

  it('counts songs and missing ones', () => {
    expect(fileSummary({ songs: 1, missing: 0 })).toBe('Remembers 1 song');
    expect(fileSummary({ songs: 1200, missing: 2 })).toBe('Remembers 1,200 songs, 2 of them not found right now');
  });

  it('sums up added songs', () => {
    expect(addedSummary([song('Harbor Lights/Salt/01 Low Tide.flac')], [])).toBe('Added Harbor Lights/Salt/01 Low Tide.flac');
    expect(addedSummary([song('a'), song('b'), song('c', true)], ['x.txt'])).toBe(
      'Added 2 songs. 1 song was already there. 1 file couldn’t be added',
    );
    expect(addedSummary([], [])).toBe('Nothing added');
  });

  it('knows song files', () => {
    expect(isSongName('Track.FLAC')).toBe(true);
    expect(isSongName('cover.jpg')).toBe(false);
  });
});
